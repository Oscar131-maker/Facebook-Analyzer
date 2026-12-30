"""Apify integration: run apify/facebook-posts-scraper for a page URL.

The actor walks a public Facebook page/profile feed and returns one dataset
item per post (text, reactions breakdown, shares, comments count, media
assets, optional video transcripts). Direct post URLs are accepted in
`startUrls` too — used for targeted metric refreshes.

Comments are scraped with the separate apify/facebook-comments-scraper.

apify-client v3: actor.call() returns a `Run` pydantic object, not a dict.
"""
import json
import re
from datetime import datetime, timezone
from urllib.parse import parse_qs, unquote, urlparse

from apify_client import ApifyClient

from . import db
from .config import APIFY_API_TOKEN, APIFY_CU_PRICE_USD
from .logs import log

ACTOR_ID = "apify/facebook-posts-scraper"
COMMENTS_ACTOR_ID = "apify/facebook-comments-scraper"


class ApifyError(Exception):
    pass


_FB_HOSTS = ("facebook.com", "www.facebook.com", "m.facebook.com",
             "fb.com", "www.fb.com")
# URL segments that are never part of a page/profile handle
_NON_HANDLE_SEGMENTS = {
    "posts", "videos", "photos", "photo", "reel", "reels", "share",
    "story.php", "permalink.php", "profile.php", "watch", "events",
    "groups", "p", "people", "media", "hashtag", "photo.php",
    "pg", "gaming", "marketplace",
}


def normalize_profile_url(raw: str) -> str:
    """Accept a page name, @handle, or Facebook URL and return a page URL."""
    raw = raw.strip().rstrip("/")
    if raw.startswith("http"):
        return raw
    name = raw.lstrip("@")
    return f"https://www.facebook.com/{name}/"


def username_from_url(url: str) -> str:
    """Best-effort page/profile handle for a Facebook URL.

    Handles profile.php?id=…, /p/<handle>/, /people/<name>/<id>/, group URLs
    and post permalinks — falls back to the dataset's pageName when the URL
    yields nothing usable.
    """
    try:
        parsed = urlparse(url)
    except ValueError:
        return url.rstrip("/").split("/")[-1]
    qs = parse_qs(parsed.query)
    if "profile.php" in parsed.path and qs.get("id"):
        return qs["id"][0]
    if parsed.path.startswith("/p/") or "/p/" in parsed.path:
        seg = parsed.path.split("/p/", 1)[1].split("/")[0]
        if seg:
            return seg
    segments = [s for s in parsed.path.split("/") if s]
    for seg in segments:
        if seg.lower() not in _NON_HANDLE_SEGMENTS:
            return seg
    return segments[-1] if segments else url


def _run_usage(run) -> dict:
    """Extract usage + billed USD from an apify-client Run (pydantic or dict)."""
    if isinstance(run, dict):
        usage = dict(run.get("usage") or {})
        usd = run.get("usageTotalUsd") or usage.get("USAGE_TOTAL_USD")
        run_id = run.get("id")
    else:
        usage = dict(getattr(run, "usage", None) or {})
        usd = (getattr(run, "usage_total_usd", None)
               or getattr(run, "usageTotalUsd", None)
               or usage.get("USAGE_TOTAL_USD"))
        run_id = getattr(run, "id", None)
    return {"usage": usage, "usd": usd, "run_id": run_id}


def _record_run_cost(run, operation: str, *,
                     profile_username: str | None = None,
                     post_id: str | None = None,
                     job_id: str | None = None,
                     items: int | None = None) -> None:
    """Persist the real/estimated USD cost of a finished actor run.

    Never raises: cost logging must not break a scrape.
    """
    try:
        info = _run_usage(run)
        usage, usd = info["usage"], info["usd"]
        cu = usage.get("ACTOR_COMPUTE_UNITS")
        estimated = 0
        if usd is None:
            estimated = 1
            usd = float(cu) * APIFY_CU_PRICE_USD if cu is not None else None
        db.record_cost(
            "apify", ACTOR_ID, operation,
            profile_username=profile_username, post_id=post_id, job_id=job_id,
            units=float(cu) if cu is not None else None,
            unit_kind="compute_units", items=items,
            cost_usd=float(usd) if usd is not None else None,
            estimated=estimated,
            detail=json.dumps({"run_id": info["run_id"], "usage": usage}),
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        if usd is not None:
            tag = "est." if estimated else ""
            log("info", "scrape", f"Coste run: ${usd:.4f} {tag}"
                + (f" ({cu:.4f} CU)" if cu is not None else ""), job_id)
    except Exception:  # noqa: BLE001
        pass


def _dataset_items(client: ApifyClient, run, job_id: str | None = None) -> list[dict]:
    """Iterate all items of the run's default dataset (Run object or dict)."""
    dataset_id = getattr(run, "default_dataset_id", None) or (
        run.get("defaultDatasetId") if isinstance(run, dict) else None
    )
    if not dataset_id:
        raise ApifyError("Actor run returned no default dataset id")
    log("info", "scrape", f"Leyendo dataset {dataset_id}…", job_id)
    return list(client.dataset(dataset_id).iterate_items())


def _run_ids(run) -> tuple[str | None, str | None]:
    """(run_id, default_dataset_id) from a Run object or dict."""
    if isinstance(run, dict):
        return run.get("id"), run.get("defaultDatasetId")
    return getattr(run, "id", None), getattr(run, "default_dataset_id", None)


def _call_actor(client: ApifyClient, run_input: dict,
                job_id: str | None = None):
    """Start the actor, persist run/dataset ids to the job row BEFORE waiting,
    then block until finish.

    If the server dies while waiting, the run_id + dataset_id stay on the job
    row — the already-paid dataset can be harvested via /api/jobs/{id}/recover
    instead of paying for a second run."""
    run = client.actor(ACTOR_ID).start(run_input=run_input)
    run_id, dataset_id = _run_ids(run)
    if job_id:
        db.set_job_run(job_id, run_id, dataset_id)
    log("info", "scrape",
        f"Run {run_id} en curso · dataset {dataset_id} (recuperable)", job_id)
    run = client.run(run_id).wait_for_finish()
    run_id, dataset_id = _run_ids(run)
    if job_id:
        db.set_job_run(job_id, run_id, dataset_id)
    return run


# ---------- Facebook dataset item → post row ----------

_REACTION_FIELDS = {
    "like": "reactionLikeCount",
    "love": "reactionLoveCount",
    "care": "reactionCareCount",
    "wow": "reactionWowCount",
    "haha": "reactionHahaCount",
    "sad": "reactionSadCount",
    "angry": "reactionAngryCount",
}

_VIDEO_TYPENAMES = {"Video", "VideoGraphImage"}


def _media_list(item: dict) -> list[dict]:
    """Media dicts from the raw item: `media[]` (feed shape) and
    `attachments[].media` (post/reel shape observed in production dumps)."""
    out: list[dict] = []
    media = item.get("media")
    if isinstance(media, list):
        out.extend(m for m in media if isinstance(m, dict))
    for att in item.get("attachments") or []:
        if isinstance(att, dict) and isinstance(att.get("media"), dict):
            out.append(att["media"])
    return out


def _playback_video(item: dict) -> dict:
    """short_form_video_context.playback_video — reels embed the playable
    URLs, thumbnail and permalink there."""
    ctx = item.get("short_form_video_context")
    if isinstance(ctx, dict) and isinstance(ctx.get("playback_video"), dict):
        return ctx["playback_video"]
    return {}


def _shortform_video(item: dict) -> dict:
    """short_form_video_context.video — reel metadata (thumbnail, duration,
    seo summary)."""
    ctx = item.get("short_form_video_context")
    if isinstance(ctx, dict) and isinstance(ctx.get("video"), dict):
        return ctx["video"]
    return {}


def _media_image_url(m: dict) -> str | None:
    """Best image URL for a media entry (thumbnail is the CDN image)."""
    photo = m.get("photo_image") or m.get("image") or m.get("thumbnailImage") or {}
    if isinstance(photo, dict):
        photo_url = photo.get("uri") or photo.get("url")
    else:
        photo_url = None
    pref = m.get("preferred_thumbnail")
    if isinstance(pref, dict) and isinstance(pref.get("image"), dict):
        pref_url = pref["image"].get("uri")
    else:
        pref_url = None
    return (m.get("thumbnail") or photo_url or pref_url
            or m.get("image_url") or m.get("imageUrl")
            or m.get("first_frame_thumbnail") or m.get("uri"))


def _media_video_url(m: dict) -> str | None:
    """Direct playable video URL if the actor exposes one."""
    video = m.get("video")
    if isinstance(video, dict):
        url = video.get("url") or video.get("downloadUrl") or video.get("src")
        if isinstance(url, str) and url.startswith("http"):
            return url
    legacy = m.get("videoDeliveryLegacyFields")
    if isinstance(legacy, dict):
        for key in ("browser_native_hd_url", "browser_native_sd_url"):
            url = legacy.get(key)
            if isinstance(url, str) and url.startswith("http"):
                return url
    for key in ("video_url", "videoUrl", "downloadUrl", "download_url",
                "browser_native_hd_url", "browser_native_sd_url"):
        url = m.get(key)
        if isinstance(url, str) and url.startswith("http"):
            return url
    return None


def _media_transcript(m: dict) -> str | None:
    """Video transcript embedded by the actor's captionText option."""
    video = m.get("video")
    if isinstance(video, dict):
        t = video.get("transcript")
        if isinstance(t, str) and t.strip():
            return t.strip()
    for key in ("transcript", "videoTranscript", "captionText"):
        t = m.get(key)
        if isinstance(t, str) and t.strip():
            return t.strip()
    return None


def _fb_timestamp(item: dict) -> str | None:
    if item.get("time"):
        return item["time"]
    ts = item.get("creation_time") or item.get("timestamp")
    if isinstance(ts, (int, float)) or (isinstance(ts, str) and ts.isdigit()):
        return datetime.fromtimestamp(int(ts), tz=timezone.utc).isoformat()
    return ts if isinstance(ts, str) else None


def _fb_hashtags(item: dict) -> list[str]:
    tags: list[str] = []
    message = item.get("message")
    ranges = (message.get("ranges") if isinstance(message, dict)
              else item.get("textReferences")) or []
    for ref in ranges:
        if not isinstance(ref, dict):
            continue
        entity = ref.get("entity") if isinstance(ref.get("entity"), dict) else ref
        if entity.get("__typename") and entity.get("__typename") != "Hashtag":
            continue
        ref_url = entity.get("url") or entity.get("mobileUrl") or ref.get("url") or ""
        if "/hashtag/" in ref_url:
            name = unquote(entity.get("name")
                           or ref_url.split("/hashtag/")[-1].split("?")[0].rstrip("/")
                           or "").lstrip("#")
            if name and name not in tags:
                tags.append(name)
    if not tags:
        text = (message.get("text") if isinstance(message, dict) else None) \
            or item.get("text") or ""
        tags = re.findall(r"#([\wÁÉÍÓÚÜÑáéíóúüñ]+)", text)
    return tags


def _fb_page_name(item: dict, fallback: str) -> str:
    """Page/profile handle for the post's owner."""
    user = item.get("user") or {}
    owner = item.get("short_form_video_context") or {}
    video_owner = owner.get("video_owner") if isinstance(owner, dict) else {}
    lib = item.get("pageAdLibrary") or {}
    profile_url = (user.get("profileUrl") or user.get("url")
                   or (video_owner.get("url") if isinstance(video_owner, dict) else "")) or ""
    for candidate in (item.get("pageName"), lib.get("uri_token"),
                      username_from_url(profile_url) if profile_url else None,
                      user.get("id")):
        if isinstance(candidate, str) and candidate and " " not in candidate:
            return candidate
    return fallback


def _count(value) -> int | None:
    """Coerce count fields that arrive as int, str or {'count': n}."""
    if isinstance(value, dict):
        value = value.get("count")
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _fb_top_comments(item: dict, post_id: str) -> list[dict]:
    """Slim comment dicts from the feed item's embedded `topComments[]` —
    free data the actor already returned; the comments table gets the same
    rows via _save_fb_comments."""
    raw = item.get("topComments")
    if not isinstance(raw, list):
        return []
    out: list[dict] = []
    for c in raw:
        if not isinstance(c, dict):
            continue
        row = fb_comment_to_row(c, post_id)
        if row is None:
            continue
        out.append({"id": row["id"], "text": row["text"],
                    "owner_username": row["owner_username"],
                    "likes_count": row["likes_count"],
                    "timestamp": row["timestamp"]})
    return out


def _save_fb_comments(row: dict) -> int:
    """Persist embedded topComments into the comment table. INSERT OR IGNORE —
    a paid comments-scraper run (INSERT OR REPLACE) always wins over these."""
    comments = row.get("latest_comments") or []
    saved = 0
    for c in comments:
        db.execute(
            """INSERT OR IGNORE INTO comment
               (id, post_id, text, owner_username, likes_count, timestamp, raw_json)
               VALUES (?,?,?,?,?,?,?)""",
            (c["id"], row["id"], c["text"], c["owner_username"],
             c["likes_count"], c["timestamp"], json.dumps(c)),
        )
        saved += 1
    return saved


def fb_item_to_post(item: dict, fallback_owner: str) -> dict | None:
    """Normalize a facebook-posts-scraper dataset item into the row dict
    that db.upsert_post persists. Returns None for items without an id."""
    post_id = (item.get("post_id") or item.get("postId")
               or item.get("facebookId") or item.get("feedbackId")
               or item.get("id"))
    if post_id is None:
        return None
    post_id = str(post_id)

    media = _media_list(item)
    playback = _playback_video(item)
    sf_video = _shortform_video(item)
    url = (item.get("facebookUrl") or item.get("url")
           or item.get("topLevelUrl") or item.get("reporting_url")
           or playback.get("permalink_url") or "")
    is_video = bool(
        item.get("isVideo") or item.get("is_video")
        or isinstance(item.get("video"), dict) or playback or sf_video
        or "/reel/" in url or "/videos/" in url or "fb.watch" in url
        or any(m.get("__typename") in _VIDEO_TYPENAMES or _media_video_url(m)
               for m in media)
    )
    if is_video:
        ptype = "Video"
    elif len(media) > 1:
        ptype = "Sidecar"          # multi-photo album → carousel analog
    elif len(media) == 1:
        ptype = "Image"
    else:
        ptype = "Text"

    first_media = media[0] if media else {}
    video_url = next(
        (u for u in (_media_video_url(v) for v in (playback, *media)) if u), None)
    dur_ms = (sf_video.get("playable_duration_in_ms")
              or playback.get("playable_duration_in_ms"))
    if isinstance(dur_ms, (int, float)) and dur_ms:
        video_duration = round(dur_ms / 1000)
    else:
        video_duration = (
            ((first_media.get("video") or {}).get("duration"))
            if isinstance(first_media.get("video"), dict) else None
        ) or item.get("videoDuration") or item.get("video_duration")

    transcript = item.get("videoTranscript") or item.get("transcript")
    if not isinstance(transcript, str) or not transcript.strip():
        transcript = next((t for t in (_media_transcript(m) for m in media) if t), None)
    elif transcript:
        transcript = transcript.strip()
    if not transcript:
        # seo_llm_content is the actor's AI summary of the video — the only
        # free text content reels expose; stored as transcript text.
        seo = sf_video.get("seo_llm_content")
        if isinstance(seo, dict) and isinstance(seo.get("summary"), str):
            transcript = seo["summary"].strip() or None

    message = item.get("message")
    caption = (message.get("text") if isinstance(message, dict) else None) \
        or item.get("text") or item.get("caption")

    reactions = {name: item.get(field) for name, field in _REACTION_FIELDS.items()}
    likers = _count(item.get("likers"))
    reactors = _count(item.get("unified_reactors"))
    if likers is not None:
        reactions["like"] = likers
    # total = sum of the typed counts (topReactionsCount is the number of
    # reaction TYPES, not the total — verified against likers.count data).
    typed_total = sum(v for v in reactions.values() if isinstance(v, int))
    reactions["total"] = reactors or (typed_total or None) or likers

    # feed items put the PAGE id in facebookId (== user.id) — that's not a
    # post identifier; fall back to post_id so reports/exports keep a
    # per-post code instead of the same page id on every row.
    fb_id = item.get("facebookId")
    user_id = (item.get("user") or {}).get("id")
    short_code = (post_id if (fb_id and user_id and str(fb_id) == str(user_id))
                  else (fb_id or post_id))

    row = {
        "id": post_id,
        "short_code": short_code,
        "type": ptype,
        "product_type": "reel" if "/reel/" in url else None,
        "caption": caption,
        "hashtags": _fb_hashtags(item),
        "mentions": [],
        "url": url or None,
        "timestamp": _fb_timestamp(item),
        "likes_count": _count(item.get("likes")) or likers,
        "comments_count": _count(item.get("comments"))
            or _count(item.get("total_comment_count")),
        "shares_count": (_count(item.get("shares"))
                         or _count(item.get("share_count_reduced"))
                         or _count(item.get("share_count"))),
        "video_play_count": (_count(item.get("viewsCount"))
                             or _count(item.get("videoPostViewCount"))
                             or _count(item.get("play_count"))
                             or _count(item.get("playCount"))
                             or _count(item.get("video_view_count"))),
        "video_duration": video_duration,
        "display_url": (_media_image_url(first_media)
                        or sf_video.get("first_frame_thumbnail")
                        or _media_image_url(playback)
                        or item.get("imageUrl") or item.get("displayUrl")),
        "video_url": video_url,
        "alt_text": (first_media.get("ocrText") or first_media.get("alt")
                     or item.get("altText")
                     or (seo.get("title") if isinstance(seo := sf_video.get("seo_llm_content"), dict) else None)),
        "first_comment": None,
        "latest_comments": _fb_top_comments(item, post_id),
        "reactions": reactions,
        "fb_transcript": transcript,
        "raw": item,
        "owner": _fb_page_name(item, fallback_owner),
    }
    return row


def _save_fb_transcript(row: dict, language: str) -> None:
    """Persist the transcript the actor embedded (captionText) for free —
    cheaper than re-transcribing with Whisper."""
    text = row.get("fb_transcript")
    if not text:
        return
    db.execute(
        """INSERT INTO transcript (post_id, text, segments_json, engine, language,
               status, updated_at)
           VALUES (?,?,?,?,?,'done',?)
           ON CONFLICT(post_id) DO UPDATE SET
               text=excluded.text, engine=excluded.engine,
               status='done', updated_at=excluded.updated_at""",
        (row["id"], text, "[]", "facebook-captionText", language,
         datetime.now(timezone.utc).isoformat()),
    )


def _persist_profile_items(items: list[dict], profile_url: str, username: str,
                           language: str, job_id: str | None = None) -> list[str]:
    """Upsert the minimal profile row + every dataset item. Returns post ids."""
    now = datetime.now(timezone.utc).isoformat()
    # Feed items embed page metadata in `user` — use it to enrich the profile.
    first = items[0] if items else {}
    first_user = first.get("user") or {}
    db.execute(
        """INSERT INTO profile (username, full_name, profile_pic_url, url,
               language, scraped_at)
           VALUES (?,?,?,?,?,?)
           ON CONFLICT(username) DO UPDATE SET
               full_name=COALESCE(excluded.full_name, profile.full_name),
               profile_pic_url=COALESCE(excluded.profile_pic_url, profile.profile_pic_url),
               url=excluded.url, language=excluded.language, scraped_at=excluded.scraped_at""",
        (username, first_user.get("name"), first_user.get("profilePic"),
         profile_url, language, now),
    )
    ids: list[str] = []
    for item in items:
        row = fb_item_to_post(item, username)
        if row is None:
            continue
        # Feed posts belong to the scraped page — attach them to its profile.
        # Using row["owner"] here breaks the FK when the owner handle differs
        # from the URL-derived username (profile.php?id=…, /p/…, reshares).
        db.upsert_post(row, username, now)
        _save_fb_transcript(row, language)
        _save_fb_comments(row)
        ids.append(row["id"])
    log("ok", "scrape", f"{len(ids)} posts guardados para @{username}", job_id)
    return ids


def _persist_url_items(items: list[dict], username: str, source: str,
                       job_id: str | None = None) -> list[str]:
    """Upsert dataset items scraped by direct post URL. Returns post ids."""
    now = datetime.now(timezone.utc).isoformat()
    ids: list[str] = []
    for item in items:
        row = fb_item_to_post(item, username)
        if row is None:
            continue
        owner = row["owner"] or username
        # Always satisfy the post→profile FK: URL-mode scrapes (refresh-top,
        # per-post refresh) can return items whose owner handle differs from
        # the requested username — same FK failure the profile path fixed by
        # attaching to `username`. INSERT OR IGNORE is a no-op when the row
        # already exists, so this costs nothing on the happy path.
        db.ensure_stub_profile(owner, now)
        db.upsert_post(row, owner, now, source=source)
        _save_fb_transcript(row, "auto")
        _save_fb_comments(row)
        ids.append(row["id"])
    return ids


def scrape_profile_posts(
    profile_url: str,
    language: str,
    results_limit: int = 30,
    only_newer_than: str | None = None,
    job_id: str | None = None,
) -> int:
    """Blocking worker: run the actor, persist profile + posts to SQLite."""
    if not APIFY_API_TOKEN:
        raise ApifyError("APIFY_API_TOKEN is not set in backend/.env")

    client = ApifyClient(APIFY_API_TOKEN)
    run_input: dict = {
        "startUrls": [{"url": profile_url}],
        "resultsLimit": results_limit,
        # captionText embeds video transcripts in the dataset at no extra cost
        "captionText": True,
    }
    if only_newer_than:
        # NB: the actor bills a surcharge per 1k results when a date
        # filter is set — the UI already warns about it.
        run_input["onlyPostsNewerThan"] = only_newer_than

    log("step", "scrape", f"Lanzando actor {ACTOR_ID} · url={profile_url} · limit={results_limit}", job_id)
    run = _call_actor(client, run_input, job_id)
    status = (run.get("status") if isinstance(run, dict)
              else getattr(run, "status", "UNKNOWN"))
    log("info", "scrape", f"Run terminado · status={status}", job_id)

    items = _dataset_items(client, run, job_id)
    log("info", "scrape", f"{len(items)} items recibidos del dataset", job_id)

    username = username_from_url(profile_url)
    _record_run_cost(run, "scrape-profile", profile_username=username,
                     job_id=job_id, items=len(items))
    return len(_persist_profile_items(items, profile_url, username, language, job_id))


def scrape_posts_by_urls(
    post_urls: list[str],
    username: str,
    job_id: str | None = None,
    source: str = "profile",
) -> int:
    """Refresh metrics for a targeted list of post URLs (B3 strategy).

    Cheap alternative to feed scrolling: each URL costs exactly one result.
    """
    if not APIFY_API_TOKEN:
        raise ApifyError("APIFY_API_TOKEN is not set in backend/.env")
    if not post_urls:
        return 0

    client = ApifyClient(APIFY_API_TOKEN)
    run_input = {
        # direct post permalinks — one dataset item per URL, resultsLimit
        # is ignored by the actor in this mode
        "startUrls": [{"url": u} for u in post_urls],
        "resultsLimit": len(post_urls),
        "captionText": True,
    }
    log("step", "scrape", f"Lanzando actor (refresh {len(post_urls)} posts por URL)", job_id)
    run = _call_actor(client, run_input, job_id)
    items = _dataset_items(client, run, job_id)
    _record_run_cost(
        run, "saved-posts-refresh" if source == "manual" else "refresh-posts",
        profile_username=None if source == "manual" else username,
        job_id=job_id, items=len(items))
    ids = _persist_url_items(items, username, source, job_id)
    log("ok", "scrape", f"{len(ids)}/{len(post_urls)} posts refrescados", job_id)
    return len(ids)


def scrape_post_comments(post_url: str, results_limit: int = 100,
                         job_id: str | None = None,
                         post_id: str | None = None) -> list[dict]:
    """Run the Facebook comments scraper for a single post URL."""
    if not APIFY_API_TOKEN:
        raise ApifyError("APIFY_API_TOKEN is not set in backend/.env")
    client = ApifyClient(APIFY_API_TOKEN)
    run_input = {
        "startUrls": [{"url": post_url}],
        "resultsLimit": results_limit,
    }
    log("step", "comments", f"Lanzando actor (comments) · {post_url}", job_id)
    run = client.actor(COMMENTS_ACTOR_ID).start(run_input=run_input)
    run_id, dataset_id = _run_ids(run)
    if job_id:
        db.set_job_run(job_id, run_id, dataset_id)
    run = client.run(run_id).wait_for_finish()
    items = _dataset_items(client, run, job_id)
    _record_run_cost(run, "comments", post_id=post_id,
                     job_id=job_id, items=len(items))
    log("ok", "comments", f"{len(items)} comentarios recibidos", job_id)
    return items


def fb_comment_to_row(c: dict, post_id: str) -> dict | None:
    """Normalize a facebook-comments-scraper dataset item into the row dict
    the API persists in the comment table."""
    cid = c.get("id") or c.get("commentId")
    author = c.get("author") or c.get("user") or {}
    text = c.get("text") or c.get("message") or ""
    if cid is None:
        # synthetic id — stable across refreshes of the same position
        cid = f"{post_id}:{abs(hash((author.get('name'), text))) & 0xFFFFFFFF}"
    ts = (c.get("date") or c.get("createdTime") or c.get("timestamp")
          or c.get("time"))
    if isinstance(ts, (int, float)):
        ts = datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()
    return {
        "id": str(cid),
        "post_id": post_id,
        "text": text,
        "owner_username": (author.get("name") or author.get("id")
                           or c.get("authorName")),
        "likes_count": (c.get("likesCount") or c.get("likes")
                        or c.get("likeCount")),
        "timestamp": ts,
        "raw": c,
    }


# ---------- Orphaned-run recovery ----------
# If the server dies mid-scrape, the paid-for Apify dataset is still there.
# These helpers re-harvest it by dataset id — no new actor run, no new cost.


def _recover_items(client: ApifyClient, dataset_id: str,
                   job_id: str | None = None) -> list[dict]:
    log("step", "scrape", f"Recuperando dataset huérfano {dataset_id}…", job_id)
    return _dataset_items(client, {"defaultDatasetId": dataset_id}, job_id)


def _record_recovered_cost(client: ApifyClient, run_id: str | None,
                           operation: str, username: str | None,
                           job_id: str | None, items: int) -> None:
    if not run_id:
        return
    try:
        run = client.run(run_id).get()
    except Exception:  # noqa: BLE001 — cost logging must never break recovery
        return
    if run:
        _record_run_cost(run, operation, profile_username=username,
                         job_id=job_id, items=items)


def recover_profile_posts(dataset_id: str, username: str, language: str = "auto",
                          run_id: str | None = None,
                          job_id: str | None = None) -> list[str]:
    """Harvest the dataset of a finished-but-interrupted profile scrape."""
    client = ApifyClient(APIFY_API_TOKEN)
    items = _recover_items(client, dataset_id, job_id)
    _record_recovered_cost(client, run_id, "scrape-profile",
                           username, job_id, len(items))
    url = f"https://www.facebook.com/{username}/"
    return _persist_profile_items(items, url, username, language, job_id)


def recover_url_posts(dataset_id: str, username: str | None = None,
                      source: str = "manual", run_id: str | None = None,
                      job_id: str | None = None) -> list[str]:
    """Harvest the dataset of a finished-but-interrupted post-URL scrape."""
    client = ApifyClient(APIFY_API_TOKEN)
    items = _recover_items(client, dataset_id, job_id)
    _record_recovered_cost(
        client, run_id,
        "saved-posts-refresh" if source == "manual" else "refresh-posts",
        None if source == "manual" else username, job_id, len(items))
    return _persist_url_items(items, username or "manual", source, job_id)
