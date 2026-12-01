"""
ulearn.py — ULearn scraper using Playwright (headless browser)
==============================================================
ULearn (https://ulearn.utem.edu.my/hub) uses Microsoft Office 365 OIDC.
There is no form login and no accessible Moodle token page.

Strategy: Drive a real Chromium browser through the full Microsoft
OAuth2 / OIDC flow, then scrape courses after authentication.

Student provides:
  - email   : MatricNo@student.utem.edu.my
  - password: their Office 365 / UTeM password

Credentials are used in-memory only and never stored.

Public API
----------
    scrape_ulearn(email, password, user_id, supabase_client)
        → {"status": "ok", "courses_found": N, "notes_imported": M}
        → raises ULearnError on auth failure / connectivity issue
"""

import os
import io
import re
import json
import base64
import time
import logging
from typing import Optional
from urllib.parse import urljoin

from bs4 import BeautifulSoup

log = logging.getLogger(__name__)

ULEARN_BASE   = "https://ulearn.utem.edu.my/hub"
DASHBOARD_URL = f"{ULEARN_BASE}/my"
OIDC_URL      = f"{ULEARN_BASE}/auth/oidc/"

MAX_COURSES   = 20
MAX_RESOURCES = 50
MAX_WEEKS     = 14       # weekly sections to check per course (WEEK 01..14)
MAX_PDF_CHARS = 40000    # raised — cleaned text is much shorter than raw
MAX_PDF_PAGES = 60       # max pages to extract per PDF
IMG_MAX_WIDTH = 800      # px — resize slides to this width before JPEG compress
IMG_QUALITY   = 72       # JPEG quality for slide images
NAV_TIMEOUT   = 40_000   # ms
CLICK_TIMEOUT = 15_000

# Moodle activity types that carry lecture content — all others are skipped
LECTURE_MODTYPES = {"resource", "page", "book", "lesson", "folder"}
# URL-type activities are included only when their title suggests lecture material
URL_LECTURE_KEYWORDS = re.compile(
    r"lec|lecture|slide|note|chapter|topic|week|modul|kuliah",
    re.IGNORECASE,
)
# Title patterns that identify non-lecture content to exclude
NON_LECTURE_TITLE = re.compile(
    r"\b(lab|tutorial|assignment|submission|quiz|activity|praktis|amali|"
    r"practicum|exercise|worksheet|feedback|survey|forum|discussion|"
    r"test|exam|midterm|final|project|report|video\s+online)\b",
    re.IGNORECASE,
)

# Directory for debug screenshots/HTML when login fails (helps diagnose
# MFA prompts, layout changes, etc.). Set ULEARN_DEBUG_DIR=/path in .env
# to enable; defaults to off (None) to avoid filling disk in production.
DEBUG_DIR = os.environ.get("ULEARN_DEBUG_DIR")  # e.g. "/app/debug"


class ULearnError(Exception):
    pass


def _save_debug(page, label: str) -> None:
    """Save a screenshot + HTML snapshot for diagnosing login failures.
    No-op unless ULEARN_DEBUG_DIR is set in the environment.
    Never raises — debugging must not crash the scrape.
    """
    if not DEBUG_DIR:
        return
    try:
        os.makedirs(DEBUG_DIR, exist_ok=True)
        ts = int(time.time())
        png_path  = os.path.join(DEBUG_DIR, f"{label}_{ts}.png")
        html_path = os.path.join(DEBUG_DIR, f"{label}_{ts}.html")
        page.screenshot(path=png_path, full_page=True)
        with open(html_path, "w", encoding="utf-8") as f:
            f.write(page.content())
        log.info("[ULearn] Debug snapshot saved: %s / %s (url=%s)",
                 png_path, html_path, page.url)
    except Exception as exc:
        log.debug("[ULearn] Debug snapshot failed: %s", exc)


# ── Main entry point ──────────────────────────────────────────────────────────
def scrape_ulearn(email: str, password: str, user_id: str, sb) -> dict:
    """
    Full pipeline:
      1. Launch headless Chromium via Playwright
      2. Click "UTeM Login" → Microsoft OIDC → enter email + password
      3. Enumerate enrolled courses via Moodle dashboard
      4. Scrape course content pages
      5. Store notes in Supabase (deduplicated)
    """
    try:
        from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout
    except ImportError:
        raise ULearnError(
            "Playwright is not installed. "
            "Run: pip install playwright && playwright install chromium"
        )

    email    = email.strip().lower()
    password = password.strip()

    if not email.endswith("@student.utem.edu.my"):
        # Accept bare matric numbers too, append domain
        if "@" not in email:
            email = f"{email}@student.utem.edu.my"

    log.info("[ULearn] Starting Playwright browser for %s", email)

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True,
            args=[
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
            ],
        )
        ctx  = browser.new_context(
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
            viewport={"width": 1280, "height": 800},
        )
        page = ctx.new_page()

        try:
            result = _run_scrape(page, email, password, user_id, sb)
        finally:
            password = None   # clear from scope ASAP
            try:
                browser.close()
            except Exception:
                pass

    return result


def _run_scrape(page, email: str, password: str, user_id: str, sb) -> dict:
    from playwright.sync_api import TimeoutError as PWTimeout

    # ── Step 1: Navigate directly to OIDC URL ────────────────────────────────
    # The "UTeM Login" link is inside a Bootstrap modal on the hub page —
    # it's hidden until the user clicks a trigger button.
    # Skip all that and go straight to the OIDC endpoint, which immediately
    # redirects to Microsoft's login page.
    log.info("[ULearn] Navigating directly to OIDC endpoint")
    try:
        page.goto(OIDC_URL, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
    except Exception as e:
        raise ULearnError(f"Cannot reach ULearn: {e}") from e

    # ── Step 2: Microsoft OIDC — email step ──────────────────────────────────
    log.info("[ULearn] Waiting for Microsoft login page")
    try:
        page.wait_for_url("**/microsoftonline.com/**", timeout=NAV_TIMEOUT)
    except PWTimeout:
        # Maybe we're already on a login page with a different URL structure
        cur = page.url
        if "login" not in cur.lower() and "ulearn" in cur.lower():
            raise ULearnError(
                "ULearn OIDC did not redirect to Microsoft login. "
                "The portal configuration may have changed."
            )
        # Otherwise continue and try to find the email field anyway

    log.info("[ULearn] Entering email: %s", email)
    try:
        email_field = page.locator("input[type='email'], input[name='loginfmt']").first
        email_field.wait_for(timeout=CLICK_TIMEOUT)
        email_field.fill(email)
        # Click "Next" explicitly — Enter doesn't always submit on
        # custom-branded Microsoft login pages.
        next_btn = page.locator(
            "input[type='submit'], button[type='submit'], "
            "input#idSIButton9, button:has-text('Next')"
        ).first
        try:
            next_btn.click(timeout=5_000)
        except PWTimeout:
            page.keyboard.press("Enter")
    except PWTimeout:
        _save_debug(page, "no_email_field")
        raise ULearnError(
            "Microsoft login email field not found. "
            f"Current page: {page.url}"
        )

    # ── Step 3: Password step ─────────────────────────────────────────────────
    log.info("[ULearn] Entering password")
    try:
        pass_field = page.locator("input[type='password'], input[name='passwd']").first
        pass_field.wait_for(timeout=CLICK_TIMEOUT)
        pass_field.fill(password)

        # Click "Sign in" explicitly — Enter doesn't reliably submit on
        # UTeM's custom-branded Office 365 login page.
        signin_btn = page.locator(
            "input[type='submit'], button[type='submit'], "
            "input#idSIButton9, button:has-text('Sign in')"
        ).first
        try:
            signin_btn.click(timeout=5_000)
        except PWTimeout:
            page.keyboard.press("Enter")
    except PWTimeout:
        _save_debug(page, "no_password_field")
        body = page.content().lower()
        if any(p in body for p in ["account doesn't exist", "no account found", "this username may be incorrect"]):
            raise ULearnError(
                f"Account not found for {email}. "
                "Make sure your email is MatricNo@student.utem.edu.my"
            )
        raise ULearnError(
            "Microsoft password field not found. "
            f"Current page: {page.url}"
        )

    # ── Step 4: Handle "Stay signed in?" prompt (optional) ───────────────────
    # Microsoft shows this after successful password auth. Click "No" to
    # avoid persistent sessions; fall back to "Yes"/idSIButton9 if "No" isn't found.
    try:
        page.wait_for_timeout(1500)  # let the page settle after sign-in click
        stay_prompt = page.locator("#KmsiDescription, #idDiv_SAOTCS_Title, [id*='Kmsi']").first
        stay_prompt.wait_for(timeout=5_000)
        log.debug("[ULearn] 'Stay signed in' prompt detected")
        no_btn = page.locator("input#idBtn_Back, input[value='No']").first
        try:
            no_btn.click(timeout=3_000)
        except PWTimeout:
            page.locator("input#idSIButton9").first.click(timeout=3_000)
    except PWTimeout:
        pass   # prompt didn't appear, that's fine

    # ── Step 5: Wait for redirect back to ULearn ──────────────────────────────
    log.info("[ULearn] Waiting for ULearn redirect after OIDC")
    try:
        # Accept any ULearn page — /hub/my, /hub/, /hub/course/...
        page.wait_for_url("**/ulearn.utem.edu.my/**", timeout=NAV_TIMEOUT)
    except PWTimeout:
        cur  = page.url
        body = page.content().lower()

        # Save a debug screenshot + HTML so we can inspect what page we're stuck on
        _save_debug(page, "login_stuck")

        # ── MFA / 2FA detection ──────────────────────────────────────────────
        mfa_phrases = [
            "verify your identity", "approve sign in", "enter the code",
            "authenticator app", "we sent a code", "verification code",
            "two-factor", "2-step verification", "additional verification",
            "microsoft authenticator", "stay signed in",  # may indicate MFA flow stalled
            "push notification", "security info",
        ]
        if any(p in body for p in mfa_phrases) or "common/sas" in cur.lower():
            raise ULearnError(
                "Your account requires Multi-Factor Authentication (MFA) — "
                "a code or approval on your phone is needed. "
                "Automated import cannot complete MFA. "
                "See the 'Try Again' tips below for alternatives."
            )

        # Microsoft-specific error phrases
        if any(p in body for p in ["incorrect password", "wrong password", "password is incorrect", "that password is incorrect"]):
            raise ULearnError(
                "Incorrect Office 365 password. "
                "Please check your UTeM email password and try again."
            )
        if any(p in body for p in ["account doesn't exist", "no account found", "this username may be incorrect"]):
            raise ULearnError(
                f"Account not found for {email}. "
                "Make sure your email is MatricNo@student.utem.edu.my"
            )
        if "microsoftonline" in cur or "login.microsoft" in cur:
            # Grab visible error element if present
            err_msg = ""
            try:
                err_msg = page.locator("#errorText, #HeadingText, .alert").first.inner_text(timeout=2000)
            except Exception:
                pass
            raise ULearnError(
                "Microsoft login did not complete. "
                + (err_msg.strip() or f"Stuck at: {cur}")
            )
        raise ULearnError(
            f"Login failed — unexpected redirect to: {cur}"
        )

    log.info("[ULearn] Successfully authenticated, now at: %s", page.url)

    # ── Step 6: Discover enrolled courses ─────────────────────────────────────
    # The real "My Courses" page is at /hub/courses/my/ (NOT /my/courses.php —
    # that 404s). Confirmed from the live navbar link:
    #   <a class="nav-link" href="https://ulearn.utem.edu.my/hub/courses/my/">My Courses</a>
    courses = []

    try:
        page.goto(f"{ULEARN_BASE}/courses/my/", timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
        try:
            page.wait_for_selector("table", timeout=8_000)
        except Exception:
            pass
        _save_debug(page, "courses_my_raw")

        # _extract_my_courses_table handles pagination (Previous/1/2/Next)
        # internally — the "Show entries" dropdown has no effect on this
        # custom (non-DataTables) table, confirmed via screenshot.
        courses = _extract_my_courses_table(page)
        log.info("[ULearn] Found %d courses on /courses/my/ table", len(courses))

        if not courses:
            _save_debug(page, "courses_my_page_empty")
    except Exception as exc:
        log.debug("[ULearn] /courses/my/ failed: %s", exc)

    # ── Fallback 1: /my dashboard "Course overview" block ────────────────────
    if not courses:
        try:
            page.goto(DASHBOARD_URL, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
            page.wait_for_selector(
                "a[href*='/course/view.php'], .course-info-container, [data-region='course-content']",
                timeout=8_000,
            )
        except Exception:
            pass
        html    = page.content()
        courses = _parse_courses(html)
        log.info("[ULearn] Found %d courses on /my", len(courses))

    # ── Fallback 2: Moodle AJAX — enrolled courses by timeline classification ─
    if not courses:
        _save_debug(page, "dashboard_no_courses")
        try:
            courses = _fetch_courses_via_ajax(page)
            log.info("[ULearn] Found %d courses via AJAX", len(courses))
        except Exception as exc:
            log.debug("[ULearn] AJAX course fetch failed: %s", exc)

    # ── Fallback 3: course catalog (last resort) ──────────────────────────────
    if not courses:
        try:
            page.goto(f"{ULEARN_BASE}/course/management.php?viewmode=courses",
                      timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
            page.wait_for_timeout(2000)
            html2   = page.content()
            courses = _parse_courses(html2)
            log.info("[ULearn] Found %d courses on /course/management.php", len(courses))
            if not courses:
                _save_debug(page, "management_no_courses")
        except Exception as exc:
            log.debug("[ULearn] management.php fallback failed: %s", exc)

    if not courses:
        return {
            "status":         "ok",
            "courses_found":  0,
            "notes_imported": 0,
            "message": "Logged in but no enrolled courses found on the dashboard.",
        }

    # ── Step 7: Scrape each course ────────────────────────────────────────────
    notes_imported   = 0
    course_summaries = []

    for course in courses[:MAX_COURSES]:
        try:
            page.goto(course["url"], timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
            cur  = page.url
            body = page.content()

            # ── Detect cross-instance auth issues ─────────────────────────────
            # Each course may live on a different Moodle instance
            # (ulearn-1.utem.edu.my/sem2202526_hl, etc.). The session cookie
            # from ulearn.utem.edu.my/hub may not authenticate there — if so
            # we'd be redirected to a login/OIDC page.
            if "login" in cur.lower() or "microsoftonline" in cur.lower() \
               or "auth/oidc" in cur.lower():
                log.warning(
                    "[ULearn] Course '%s' (id=%s) redirected to login (%s) — "
                    "not authenticated on this Moodle instance.",
                    course["name"], course["id"], cur,
                )
                _save_debug(page, f"course_{course['id']}_auth_redirect")
                course_summaries.append({"course": course["name"], "imported": 0,
                                          "note": "auth_required_on_instance"})
                continue

            # Detect "course doesn't exist" error pages — means the ID we
            # extracted for this course (course['name']) is wrong.
            if "can't find data record in database table course" in body.lower() \
               or "course doesn't exist" in body.lower():
                log.warning(
                    "[ULearn] Course ID %s (name='%s') does not exist on %s",
                    course["id"], course["name"], course["url"],
                )
                _save_debug(page, f"course_{course['id']}_invalid")
                continue

            try:
                page.wait_for_selector("li.activity, .activity-item, [data-region='activity-information']",
                                        timeout=5_000)
            except Exception:
                pass
            time.sleep(0.5)
            html = page.content()
            resources = _parse_course_page(html, course, page)
            if not resources:
                _save_debug(page, f"course_{course['id']}_no_resources")

            # ── Weekly lecture PDFs ────────────────────────────────────────────
            # _parse_course_page may have navigated `page` away to a
            # "TEACHING PLAN" section (to extract the ETP PDF). Return to the
            # main course page first so the section-link discovery below
            # reads the correct navigation tree.
            try:
                page.goto(course["url"], timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
                page.wait_for_timeout(500)
            except Exception as exc:
                log.debug("[ULearn] Could not return to course page before week scrape: %s", exc)

            try:
                week_resources = _scrape_week_lectures(page, course)
                resources.extend(week_resources)
                log.info("[ULearn] Course '%s' → %d weekly lecture notes",
                         course["name"], len(week_resources))
            except Exception as exc:
                log.warning("[ULearn] Week-lecture scrape failed for '%s': %s",
                             course["name"], exc)

            n = _store_notes(sb, user_id, course, resources)
            notes_imported += n
            course_summaries.append({"course": course["name"], "imported": n})
            log.info("[ULearn] Course '%s' → %d resources, %d stored",
                     course["name"], len(resources), n)
        except Exception as exc:
            log.warning("[ULearn] Skipping course '%s': %s", course["name"], exc)

    result = {
        "status":         "ok",
        "courses_found":  len(courses),
        "notes_imported": notes_imported,
        "courses":        course_summaries,
    }

    auth_blocked = sum(1 for c in course_summaries if c.get("note") == "auth_required_on_instance")
    if auth_blocked and notes_imported == 0:
        result["message"] = (
            f"Found {len(courses)} courses, but {auth_blocked} required a separate "
            f"login on their own Moodle instance (e.g. ulearn-1.utem.edu.my) that "
            f"this session couldn't access. Try logging into that instance "
            f"directly in your browser first, then re-run the import."
        )

    return result


# ── "My Courses" custom table extraction ──────────────────────────────────────
def _extract_my_courses_table(page) -> list:
    """
    The /courses/my/ page uses a jQuery DataTables table (class='displaylearning')
    with a default page length of 5 rows. The scraper must set the length
    dropdown to 500 BEFORE reading the HTML — otherwise only 5 rows are
    visible in the DOM and the rest of the enrolled courses are missed.

    The "View" button href points to a per-faculty/semester Moodle instance
    (e.g. https://ulearn-1.utem.edu.my/sem2202526_ictm/course/view.php?id=7932).
    We use these URLs verbatim — never rewrite to ULEARN_BASE (/hub).
    """
    courses = []
    seen_ids = set()

    # ── Step 1: Expand DataTables to show ALL rows ────────────────────────────
    # The length select has name="learning_length" with options [5,10,20,50,100,200,500].
    # Selecting "500" triggers DataTables to re-render all rows into the DOM.
    try:
        page.wait_for_selector("table.displaylearning", timeout=8_000)
        length_sel = page.locator("select[name='learning_length']")
        if length_sel.count() > 0:
            length_sel.select_option("500")
            page.wait_for_timeout(1000)   # let DataTables re-render
            log.info("[ULearn] Set DataTables page length to 500")
        else:
            log.debug("[ULearn] learning_length select not found — reading as-is")
    except Exception as exc:
        log.debug("[ULearn] Could not expand DataTables: %s", exc)

    # ── Step 2: Parse ALL rows from the now-expanded HTML ────────────────────
    html = page.content()
    soup = BeautifulSoup(html, "html.parser")
    table = soup.find("table", class_="displaylearning")
    if not table:
        log.warning("[ULearn] displaylearning table not found in HTML")
        return courses

    rows = table.find_all("tr")[1:]  # skip header row
    log.info("[ULearn] displaylearning table has %d data rows after expand", len(rows))

    for row in rows:
        try:
            cells = row.find_all("td")
            if len(cells) < 2:
                continue

            # Column 1 = course name cell (contains two links: name + "View")
            name_cell = cells[1]
            # First link is the course name link
            name_link = name_cell.find("a", href=re.compile(r"/course/view\.php"))
            if not name_link:
                continue

            # Use the href from the name link (or "View" link — same URL)
            href = name_link.get("href", "")
            if not href or "/course/view.php" not in href:
                # Fallback: find any View link in this row
                view_link = row.find("a", string=re.compile(r"^View$", re.IGNORECASE))
                href = view_link.get("href", "") if view_link else ""

            if not href or "/course/view.php" not in href:
                continue

            full_url = urljoin(page.url, href)
            m = re.search(r"\bid=(\d+)", full_url)
            if not m:
                continue
            cid = m.group(1)
            if cid in seen_ids:
                continue

            # Build clean course name: strip lecturer suffix after last space-dash
            raw_name = name_link.get_text(separator=" ", strip=True)
            # Name cell often looks like "BAXI3143 EVOLUTIONARY COMPUTINGBAXI3143 (REHAN)"
            # Split on the course code pattern repeated to get just the human name
            clean = re.split(r"\s+[A-Z]{3,5}\d{4}", raw_name)
            name = clean[0].strip() if clean else raw_name.strip()
            if len(name) < 3:
                name = raw_name.strip()

            seen_ids.add(cid)
            courses.append({"id": cid, "name": name, "url": full_url})
            log.info("[ULearn] Course found: %s → %s", name, full_url)

        except Exception as exc:
            log.debug("[ULearn] Row parse failed: %s", exc)

    return courses


# ── AJAX course discovery ──────────────────────────────────────────────────────
def _fetch_courses_via_ajax(page) -> list:
    """
    Calls Moodle's internal AJAX service (lib/ajax/service.php) to fetch
    enrolled courses via core_course_get_enrolled_courses_by_timeline_classification.
    This is the same call the Adaptable theme's "My Courses" dropdown and the
    Dashboard "Course overview" block use to populate their content via JS —
    calling it directly works even if the rendered HTML never showed it.

    Uses page.evaluate() so the request carries the browser's session cookies
    and Moodle's sesskey automatically.
    """
    # Moodle exposes the session key as M.cfg.sesskey in the global JS config
    sesskey = page.evaluate("() => (window.M && M.cfg && M.cfg.sesskey) || ''")
    if not sesskey:
        log.debug("[ULearn] No sesskey found for AJAX call")
        return []

    ajax_url = f"{ULEARN_BASE}/lib/ajax/service.php?sesskey={sesskey}&info=core_course_get_enrolled_courses_by_timeline_classification"

    payload = [{
        "index": 0,
        "methodname": "core_course_get_enrolled_courses_by_timeline_classification",
        "args": {
            "offset": 0,
            "limit": 0,
            "classification": "all",
            "sort": "fullname",
        },
    }]

    result = page.evaluate(
        """async ([url, body]) => {
            const r = await fetch(url, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(body),
                credentials: 'same-origin',
            });
            return await r.json();
        }""",
        [ajax_url, payload],
    )

    courses = []
    try:
        data = result[0]["data"]["courses"]
    except (KeyError, IndexError, TypeError):
        log.debug("[ULearn] Unexpected AJAX response shape: %s", result)
        return []

    for c in data:
        cid  = str(c.get("id", ""))
        name = c.get("fullname", "").strip()
        if not cid or len(name) < 3:
            continue
        courses.append({
            "id":   cid,
            "name": name,
            "url":  f"{ULEARN_BASE}/course/view.php?id={cid}",
        })

    return courses


# ── Weekly lecture PDF extraction ──────────────────────────────────────────────
def _scrape_week_lectures(page, course: dict) -> list:
    """
    The course sidebar/navigation tree lists section links — GENERAL INFO,
    TEACHING PLAN, WEEK 01 .. WEEK 14, etc. — each pointing to
    course/section.php?id=N (confirmed from real ETP source URLs like
    ".../course/section.php?id=60684"). These are normal page links, NOT
    modal triggers.

    For each WEEK NN section page, find the "Lecture" subsection's file
    links (stopping before "LAB"), download + extract PDF text via pypdf.
    """
    resources = []
    sections_found = 0
    debug_saved_no_lectures = False

    # Collect content-week section links from the current course page's nav
    # tree. Different courses name their weekly sections differently —
    # "WEEK 01", "Topic 1", "Minggu 1", "Chapter 1", etc. Match common
    # patterns first; if none match, fall back to ALL section.php links
    # (excluding obviously administrative ones) and let the "Lecture"
    # heading check decide which sections actually have content.
    html = page.content()
    soup = BeautifulSoup(html, "html.parser")

    section_pattern = re.compile(
        r"^(WEEK|TOPIC|MINGGU|TAJUK|CHAPTER|BAB)\s*0*(\d{1,2})$", re.IGNORECASE
    )
    skip_names = {
        "general info", "who am i", "teaching plan", "group",
        "books and resources", "assessment", "declaration",
        "grades", "participants", "competencies",
    }

    week_links = []
    fallback_links = []
    seen_urls = set()
    for a in soup.find_all("a", href=True):
        if "section.php" not in a["href"]:
            continue
        href = urljoin(course["url"], a["href"])
        if href in seen_urls:
            continue
        text = a.get_text(strip=True)
        m = section_pattern.match(text)
        if m:
            seen_urls.add(href)
            num = int(m.group(2))
            label = f"{m.group(1).upper()} {num:02d}"
            week_links.append((label, href))
        elif text.strip().lower() not in skip_names and len(text.strip()) > 0:
            seen_urls.add(href)
            fallback_links.append((text.strip()[:40], href))

    targets = week_links if week_links else fallback_links[:MAX_WEEKS]

    if not targets:
        log.info("[ULearn] No content sections found for course '%s'", course["name"])
        _save_debug(page, f"course_{course['id']}_no_week_cards")
        return resources

    for label, url in targets[:MAX_WEEKS]:
        sections_found += 1
        try:
            page.goto(url, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
            page.wait_for_timeout(500)
        except Exception as exc:
            log.debug("[ULearn] Could not load %s (%s): %s", label, url, exc)
            continue

        try:
            section_resources = _extract_lecture_links_from_section(page, course, label)
            resources.extend(section_resources)
            if not section_resources and not debug_saved_no_lectures:
                safe_label = re.sub(r"[^A-Za-z0-9]+", "_", label)
                _save_debug(page, f"course_{course['id']}_{safe_label}_no_lectures")
                debug_saved_no_lectures = True
        except Exception as exc:
            log.debug("[ULearn] Failed extracting %s content: %s", label, exc)

    log.info("[ULearn] Processed %d sections for course '%s'", sections_found, course["name"])
    return resources


def _extract_lecture_links_from_section(page, course: dict, week_label: str) -> list:
    """
    On the loaded WEEK NN section page (course/section.php?id=N), find the
    "Lecture" heading and collect file links until the next heading
    (e.g. "LAB") is reached. Downloads PDFs and extracts text; for
    non-PDF or unresolvable links, stores a reference note.
    """
    resources = []

    html = page.content()
    soup = BeautifulSoup(html, "html.parser")

    # Restrict to the main content area if identifiable, to avoid picking
    # up nav/sidebar links that also happen to contain "Lecture" text.
    main = (
        soup.find(attrs={"role": "main"})
        or soup.find(id="region-main")
        or soup
    )

    # Find the "Lecture" heading. UTeM Moodle themes use <h4>LECTURE</h4>
    # (uppercase, proper heading element). The previous code only checked for
    # exact lowercase "lecture" in div/span/p text and missed the real heading.
    # Priority: proper heading tags first, then fallback to inline elements.
    lecture_heading = None

    # Pass 1: look for heading tags (h1-h6) containing "LECTURE"
    for tag in main.find_all(["h1", "h2", "h3", "h4", "h5", "h6"]):
        txt = tag.get_text(strip=True).upper()
        if "LECTURE" in txt:
            lecture_heading = tag
            log.debug("[ULearn] Found lecture heading <%s>: %r", tag.name, txt)
            break

    # Pass 2: fallback — inline elements with exactly "lecture" text
    if not lecture_heading:
        for tag in main.find_all(["strong", "b", "p", "span"]):
            txt = tag.get_text(strip=True).upper()
            if txt == "LECTURE":
                lecture_heading = tag
                log.debug("[ULearn] Found lecture inline <%s>: %r", tag.name, txt)
                break

    # No lecture section found — fall back to collecting activity links
    # that look like lecture files (resource/page/book), skipping lab/assign.
    if not lecture_heading:
        log.debug("[ULearn] No 'Lecture' heading found in %s — collecting filtered activity links", week_label)
        mod_pattern = re.compile(
            r"/mod/(page|resource|folder|book|lesson)/view\.php"
        )
        all_links = main.find_all("a", href=mod_pattern)
        seen: set = set()
        for a in all_links:
            href  = urljoin(course["url"], a["href"])
            title = a.get_text(separator=" ", strip=True) or f"{week_label} material"
            if href in seen:
                continue
            seen.add(href)
            if not _is_lecture_link(href, title):
                continue
            result = _download_and_extract_pdf(page, href)
            if result:
                resources.append({
                    "title":   f"[{week_label}] {title} — {course['name']}",
                    "url":     href,
                    "content": result["text"],
                    "images":  result["images"],
                    "rtype":   "lecture_pdf",
                })
        return resources

    # Walk forward from the heading, collecting <a> links until the next
    # same-level-or-higher heading (h1-h4) or a "LAB" section marker is reached.
    # We do NOT stop at h5/h6 — those are sub-headings within the lecture section.
    links = []
    lecture_level = int(lecture_heading.name[1]) if lecture_heading.name[0] == "h" else 4
    lab_pattern = re.compile(r"^(LAB|TUTORIAL|PRACTICUM|AMALI)", re.IGNORECASE)
    for sib in lecture_heading.find_all_next():
        txt = sib.get_text(strip=True)
        # Stop at any heading at the same level or above (e.g. h4 stops at h1-h4)
        if sib.name in ("h1", "h2", "h3", "h4", "h5", "h6"):
            sib_level = int(sib.name[1])
            if sib_level <= lecture_level:
                log.debug("[ULearn] Lecture walk stopped at <%s>: %r", sib.name, txt[:40])
                break
        # Stop at inline "LAB" markers
        if sib.name in ("strong", "b", "p", "span") and lab_pattern.match(txt):
            break
        if sib.name == "a" and sib.get("href"):
            links.append(sib)

    log.info("[ULearn] %s — %d lecture link(s) found", week_label, len(links))

    seen_hrefs: set = set()
    for a in links:
        title = a.get_text(separator=" ", strip=True) or f"{week_label} Lecture"
        href  = urljoin(course["url"], a["href"])

        # Deduplicate
        if href in seen_hrefs:
            continue
        seen_hrefs.add(href)

        # Filter: only keep files that are genuine lecture materials
        if not _is_lecture_link(href, title):
            log.debug("[ULearn] Skipping non-lecture link: %s | %s", title, href)
            continue

        result = _download_and_extract_pdf(page, href)
        if result:
            resources.append({
                "title":   f"[{week_label}] {title} — {course['name']}",
                "url":     href,
                "content": result["text"],
                "images":  result["images"],
                "rtype":   "lecture_pdf",
            })
        else:
            # Non-PDF resource (e.g. page/book module) — skip silently;
            # reference-only notes add noise without usable content.
            log.debug("[ULearn] Non-PDF or empty content, skipping: %s", href)

    return resources


def _is_lecture_link(href: str, title: str) -> bool:
    """
    Returns True if the link should be included as a lecture note.
    Blocks non-lecture module types (assign, quiz, hvp, forum, etc.)
    and non-lecture title keywords (lab, tutorial, submission, etc.).
    """
    non_lecture_mods = [
        "assign", "quiz", "feedback", "hvp", "forum",
        "wiki", "scorm", "h5pactivity", "choice", "survey",
        "workshop", "glossary", "database", "chat",
    ]
    for mod in non_lecture_mods:
        if f"/mod/{mod}/" in href:
            return False
    if "/mod/url/" in href and not URL_LECTURE_KEYWORDS.search(title):
        return False
    if NON_LECTURE_TITLE.search(title):
        return False
    return True


def _clean_pdf_text(text: str) -> str:
    """
    Cleans raw text extracted from a PPTX-exported PDF:
    - Removes slide-number + date header lines  (e.g. "1 5/18/2026")
    - Removes standalone date lines
    - Removes standalone page numbers
    - Replaces checkbox □ with bullet •
    - Fixes broken hyphenation across lines
    - Collapses excess blank lines
    """
    # Fix UTF-8 bytes decoded as latin-1 (common pypdf encoding artifact)
    try:
        text = text.encode("latin-1").decode("utf-8")
    except (UnicodeDecodeError, UnicodeEncodeError):
        pass

    # Remove "N MM/DD/YYYY" slide-number+date lines
    text = re.sub(r"(?m)^\d{1,2}\s+\d{1,2}/\d{1,2}/\d{4}\s*$", "", text)
    # Remove standalone date lines  "MM/DD/YYYY"
    text = re.sub(r"(?m)^\s*\d{1,2}/\d{1,2}/\d{4}\s*$", "", text)
    # Remove standalone slide-number lines
    text = re.sub(r"(?m)^\s*\d{1,3}\s*$", "", text)

    # Replace common PPTX-to-PDF encoding artifacts
    text = text.replace("\u25a1", "•")   # □ → •
    text = text.replace("\ufffd", "")    # replacement char
    text = text.replace("\u00b7", "•")   # middle dot → bullet

    # Fix broken hyphenation across line breaks
    text = re.sub(r"-\n(\w)", r"-\1", text)

    # Trim trailing whitespace from each line
    lines = [ln.rstrip() for ln in text.split("\n")]
    text = "\n".join(lines)

    # Collapse 3+ consecutive blank lines to two
    text = re.sub(r"\n{3,}", "\n\n", text)

    return text.strip()


def _extract_pdf_images(pdf_bytes: bytes) -> list:
    """
    Renders each page of the PDF as a compressed JPEG and returns a list
    of base64-encoded strings (one per page). Only pages that contain
    meaningful visual content beyond plain text are included.

    Returns [] if PyMuPDF is not installed or rendering fails.
    """
    try:
        import fitz          # PyMuPDF
        from PIL import Image
    except ImportError:
        log.debug("[ULearn] PyMuPDF/Pillow not installed — skipping image extraction")
        return []

    images = []
    try:
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        for page_num, page in enumerate(doc):
            if page_num >= MAX_PDF_PAGES:
                break
            # Render at ~108 DPI (matrix 1.5×)
            mat = fitz.Matrix(1.5, 1.5)
            pix = page.get_pixmap(matrix=mat, alpha=False)
            img_data = pix.tobytes("png")

            # Compress with Pillow
            img = Image.open(io.BytesIO(img_data)).convert("RGB")
            if img.width > IMG_MAX_WIDTH:
                ratio = IMG_MAX_WIDTH / img.width
                img = img.resize(
                    (IMG_MAX_WIDTH, int(img.height * ratio)), Image.LANCZOS
                )
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=IMG_QUALITY, optimize=True)
            b64 = base64.b64encode(buf.getvalue()).decode()
            images.append(b64)

        doc.close()
    except Exception as exc:
        log.debug("[ULearn] PDF image extraction failed: %s", exc)

    return images


def _download_and_extract_pdf(page, url: str) -> Optional[dict]:
    """
    Downloads a file via the browser's authenticated session and extracts:
      - cleaned text  (key: 'text')
      - page images   (key: 'images' — list of base64 JPEG strings)

    Returns None if the file isn't a PDF/PPTX or extraction fails.
    Returns dict {"text": str, "images": list} on success.
    """
    try:
        resp = page.context.request.get(url, timeout=NAV_TIMEOUT)
        if resp.status != 200:
            log.debug("[ULearn] Download failed (%d) for %s", resp.status, url)
            return None

        ctype = resp.headers.get("content-type", "").lower()
        body  = resp.body()

        is_pdf = "pdf" in ctype or body[:4] == b"%PDF"
        if not is_pdf:
            return None

        # ── Text extraction ───────────────────────────────────────────────────
        try:
            from pypdf import PdfReader
        except ImportError:
            log.warning("[ULearn] pypdf not installed — cannot extract PDF text")
            return None

        reader = PdfReader(io.BytesIO(body))
        raw_parts = []
        for pg in reader.pages[:MAX_PDF_PAGES]:
            try:
                raw_parts.append(pg.extract_text() or "")
            except Exception:
                continue
        raw_text = "\n".join(raw_parts)
        cleaned  = _clean_pdf_text(raw_text)

        if len(cleaned) < 30:
            return None

        # ── Image extraction ──────────────────────────────────────────────────
        images = _extract_pdf_images(body)
        log.info("[ULearn] PDF: %d chars text, %d page images from %s",
                 len(cleaned), len(images), url)

        return {"text": cleaned[:MAX_PDF_CHARS], "images": images}

    except Exception as exc:
        log.debug("[ULearn] PDF download/extract failed for %s: %s", url, exc)
        return None


def _extract_pdf_from_section_page(page, course: dict, section_url: str) -> tuple:
    """
    Navigates to a course section page (e.g. "TEACHING PLAN") and looks for
    a file link (PDF) within it — typically the actual ETP document.
    Returns (result_dict_or_none, resolved_url).
    """
    try:
        page.goto(section_url, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
        page.wait_for_timeout(500)
    except Exception as exc:
        log.debug("[ULearn] Could not load section page %s: %s", section_url, exc)
        return None, section_url

    html = page.content()
    soup = BeautifulSoup(html, "html.parser")
    main = soup.find(attrs={"role": "main"}) or soup.find(id="region-main") or soup

    file_pattern = re.compile(
        r"/mod/resource/view\.php|pluginfile\.php.*\.(pdf|docx?|pptx?)", re.IGNORECASE
    )
    for a in main.find_all("a", href=True):
        href = a["href"]
        if file_pattern.search(href):
            full   = urljoin(section_url, href)
            result = _download_and_extract_pdf(page, full)
            if result:
                return result, full

    return None, section_url


# ── Parsing helpers ───────────────────────────────────────────────────────────
def _parse_courses(html: str) -> list:
    soup    = BeautifulSoup(html, "html.parser")
    courses = []
    seen    = set()

    for a in soup.find_all("a", href=re.compile(r"/course/view\.php\?.*\bid=\d+")):
        href = a["href"]
        m = re.search(r"\bid=(\d+)", href)
        if not m:
            continue
        cid = m.group(1)
        if cid in seen:
            continue

        name = a.get_text(separator=" ", strip=True)
        if len(name) < 4:
            name = a.get("aria-label", "") or a.get("title", "")
            name = name.strip()
        if len(name) < 4:
            continue

        skip = ["home", "dashboard", "calendar", "my courses", "profile", "grade", "go to course"]
        lname = name.lower()
        if any(w in lname for w in skip) and len(lname) < 20:
            continue

        seen.add(cid)
        url = f"{ULEARN_BASE}/course/view.php?id={cid}"
        courses.append({"id": cid, "name": name, "url": url})

    return courses


def _parse_course_page(html: str, course: dict, page=None) -> list:
    """
    Scans the course homepage for the ETP (Teaching Plan) only.
    Lecture notes are extracted week-by-week in _scrape_week_lectures.
    """
    soup      = BeautifulSoup(html, "html.parser")
    resources = []
    course_url = course["url"]

    etp_kw = ["etp", "e-tp", "teaching plan", "course outline",
               "syllabus", "silibus", "rancangan pengajaran"]

    for a in soup.find_all("a", href=True):
        text = a.get_text(strip=True).lower()
        if any(kw in text for kw in etp_kw):
            href = urljoin(course_url, a["href"])
            result = None
            images = []
            if page is not None:
                try:
                    if "section.php" in href:
                        result, href = _extract_pdf_from_section_page(page, course, href)
                    else:
                        result = _download_and_extract_pdf(page, href)
                except Exception as exc:
                    log.debug("[ULearn] ETP PDF extract failed for %s: %s", href, exc)

            if result:
                content = result["text"]
                images  = result.get("images", [])
            else:
                content = (
                    f"Electronic Teaching Plan / Course Outline\n"
                    f"Course: {course['name']}\nSource: {href}\n\n"
                    f"Official course teaching plan."
                )

            resources.append({
                "title":   f"[ETP] {course['name']}",
                "url":     href,
                "content": content[:MAX_PDF_CHARS],
                "images":  images,
                "rtype":   "etp",
            })
            break

    return resources


# ── Supabase storage ──────────────────────────────────────────────────────────
def _store_notes(sb, user_id: str, course: dict, resources: list) -> int:
    if not resources:
        return 0
    existing        = sb.table("notes").select("title").eq("user_id", user_id).execute()
    existing_titles = {row["title"] for row in (existing.data or [])}
    inserted = 0
    for res in resources:
        t = res.get("title", "Untitled")
        if t in existing_titles:
            continue
        try:
            sb.table("notes").insert({
                "user_id":  user_id,
                "title":    t,
                "subject":  course["name"],
                "content":  res.get("content", ""),
                "status":   "new",
                "file_url": res.get("url") or None,
            }).execute()
            existing_titles.add(t)
            inserted += 1
        except Exception as exc:
            log.warning("[ULearn] DB insert failed for '%s': %s", t, exc)
    return inserted

# ── PHASE 1: Scan only — discover links, download nothing ─────────────────────
def scan_ulearn(email: str, password: str) -> dict:
    """
    Logs into ULearn, discovers all enrolled courses and their lecture file
    links, but downloads NOTHING. Returns a dict:
      {
        "courses": [
          {
            "id": "...", "name": "...",
            "files": [
              {"title": "...", "url": "...", "week": "WEEK 01", "section_url": "..."},
              ...
            ]
          }, ...
        ]
      }
    Credentials are discarded immediately after use.
    """
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise ULearnError("Playwright not installed.")

    email = email.strip().lower()
    if "@" not in email:
        email = f"{email}@student.utem.edu.my"

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True,
            args=["--no-sandbox","--disable-setuid-sandbox",
                  "--disable-dev-shm-usage","--disable-gpu"],
        )
        ctx  = browser.new_context(
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
            viewport={"width": 1280, "height": 800},
        )
        page = ctx.new_page()
        try:
            result = _run_scan(page, email, password)
        finally:
            password = None
            try: browser.close()
            except Exception: pass
    return result


def _run_scan(page, email: str, password: str) -> dict:
    # Auth using the shared helper (identical to _run_scrape steps 1-5)
    _auth_playwright(page, email, password)

    # ── Discover courses ──────────────────────────────────────────────────────
    courses = []
    try:
        page.goto(f"{ULEARN_BASE}/courses/my/", timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
        try: page.wait_for_selector("table", timeout=8_000)
        except Exception: pass
        courses = _extract_my_courses_table(page)
    except Exception as exc:
        log.debug("[Scan] /courses/my/ failed: %s", exc)

    if not courses:
        try:
            page.goto(DASHBOARD_URL, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
            page.wait_for_timeout(2000)
            courses = _parse_courses(page.content())
        except Exception: pass

    # ── Fallback: Moodle AJAX — enrolled courses by timeline classification ──
    # Same fallback _run_scrape uses; without it, the scan flow had one fewer
    # chance to recover than the legacy full-auto-import flow did.
    if not courses:
        try:
            courses = _fetch_courses_via_ajax(page)
            log.info("[Scan] Found %d courses via AJAX fallback", len(courses))
        except Exception as exc:
            log.debug("[Scan] AJAX course fetch failed: %s", exc)

    # ── Fallback: course catalog (last resort) ───────────────────────────────
    if not courses:
        try:
            page.goto(f"{ULEARN_BASE}/course/management.php?viewmode=courses",
                      timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
            page.wait_for_timeout(2000)
            courses = _parse_courses(page.content())
            log.info("[Scan] Found %d courses on /course/management.php", len(courses))
        except Exception as exc:
            log.debug("[Scan] management.php fallback failed: %s", exc)

    if not courses:
        raise ULearnError("No enrolled courses found.")

    # ── For each course: collect file links only (no download) ───────────────
    result_courses = []
    for course in courses[:MAX_COURSES]:
        try:
            # Navigate to the course page. If the course lives on a different
            # Moodle instance (ulearn-1.utem.edu.my), Moodle triggers an automatic
            # cross-instance SSO chain:
            #   course page → auth/oidc → microsoftonline.com → back → course page
            # We let the full redirect chain complete by waiting for course/view.php.
            # We do NOT check intermediate URLs (auth/oidc, microsoftonline) —
            # those are transient and checking them mid-redirect causes false skips.
            try:
                page.goto(course["url"], timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
            except Exception:
                pass

            # Wait for the full SSO redirect chain to finish landing on a course page
            cur = page.url
            if "course/view.php" not in cur:
                log.info("[Scan] '%s' — waiting for SSO redirect to complete…", course["name"])
                try:
                    page.wait_for_url("**/course/view.php**", timeout=NAV_TIMEOUT)
                    cur = page.url
                except Exception:
                    cur = page.url
                    # After full timeout still not on course page — try going there again
                    # (sometimes a second attempt works after SSO cookies are established)
                    if "course/view.php" not in cur:
                        log.info("[Scan] Retrying direct navigation for '%s'", course["name"])
                        try:
                            page.goto(course["url"], timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
                            cur = page.url
                        except Exception:
                            cur = page.url

            # Final check: if still not on a course page, genuinely skip
            if "course/view.php" not in cur:
                log.warning("[Scan] Could not reach course page for '%s' (at: %s)", course["name"], cur)
                continue

            page.wait_for_timeout(500)

            files = _scan_course_files(page, course)
            if files:
                result_courses.append({
                    "id":    course["id"],
                    "name":  course["name"],
                    "url":   course["url"],
                    "files": files,
                })
                log.info("[Scan] Course '%s' → %d files", course["name"], len(files))
            else:
                log.info("[Scan] Course '%s' → 0 files (no lecture resources found)", course["name"])
        except Exception as exc:
            log.warning("[Scan] Skipping course '%s': %s", course["name"], exc)

    return {"courses": result_courses}


def _scan_course_files(page, course: dict) -> list:
    """
    Scans a course page and all weekly sections, returning file link metadata
    WITHOUT downloading anything.
    Returns list of dicts: {title, url, week, mime_hint}
    """
    files = []
    seen_urls = set()
    html  = page.content()
    soup  = BeautifulSoup(html, "html.parser")

    # ── ETP link ─────────────────────────────────────────────────────────────
    etp_kw = ["etp","e-tp","teaching plan","course outline","syllabus","rancangan pengajaran"]
    for a in soup.find_all("a", href=True):
        if any(kw in a.get_text(strip=True).lower() for kw in etp_kw):
            href = urljoin(course["url"], a["href"])
            if href not in seen_urls:
                seen_urls.add(href)
                files.append({"title": f"[ETP] {course['name']}", "url": href,
                               "week": "Teaching Plan", "mime_hint": "pdf"})
            break

    # ── Weekly sections ───────────────────────────────────────────────────────
    section_pattern = re.compile(
        r"^(WEEK|TOPIC|MINGGU|TAJUK|CHAPTER|BAB)\s*0*(\d{1,2})$", re.IGNORECASE
    )
    skip_names = {"general info","who am i","teaching plan","group",
                  "books and resources","assessment","declaration",
                  "grades","participants","competencies"}

    week_links = []
    fallback_links = []
    seen_sec = set()
    for a in soup.find_all("a", href=True):
        if "section.php" not in a["href"]:
            continue
        href = urljoin(course["url"], a["href"])
        if href in seen_sec:
            continue
        text = a.get_text(strip=True)
        m = section_pattern.match(text)
        if m:
            seen_sec.add(href)
            num = int(m.group(2))
            week_links.append((f"{m.group(1).upper()} {num:02d}", href))
        elif text.strip().lower() not in skip_names and len(text.strip()) > 0:
            seen_sec.add(href)
            fallback_links.append((text.strip()[:40], href))

    targets = week_links if week_links else fallback_links[:MAX_WEEKS]

    for label, url in targets[:MAX_WEEKS]:
        try:
            page.goto(url, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
            page.wait_for_timeout(400)
        except Exception:
            continue

        sec_html = page.content()
        sec_soup = BeautifulSoup(sec_html, "html.parser")
        main = (sec_soup.find(attrs={"role":"main"})
                or sec_soup.find(id="region-main") or sec_soup)

        # Find lecture heading
        lecture_heading = None
        for tag in main.find_all(["h1","h2","h3","h4","h5","h6"]):
            if "LECTURE" in tag.get_text(strip=True).upper():
                lecture_heading = tag; break
        if not lecture_heading:
            for tag in main.find_all(["strong","b","p","span"]):
                if tag.get_text(strip=True).upper() == "LECTURE":
                    lecture_heading = tag; break

        # Collect links
        if lecture_heading:
            lecture_level = int(lecture_heading.name[1]) if lecture_heading.name[0] == "h" else 4
            lab_pat = re.compile(r"^(LAB|TUTORIAL|PRACTICUM|AMALI)", re.IGNORECASE)
            for sib in lecture_heading.find_all_next():
                txt = sib.get_text(strip=True)
                if sib.name in ("h1","h2","h3","h4","h5","h6"):
                    if int(sib.name[1]) <= lecture_level: break
                if sib.name in ("strong","b","p","span") and lab_pat.match(txt): break
                if sib.name == "a" and sib.get("href"):
                    href = urljoin(course["url"], sib["href"])
                    title = sib.get_text(separator=" ", strip=True) or f"{label} Lecture"
                    if href not in seen_urls and _is_lecture_link(href, title):
                        seen_urls.add(href)
                        files.append({"title": f"[{label}] {title}",
                                      "url": href, "week": label, "mime_hint": "pdf"})
        else:
            # fallback: all resource/page/book links
            mod_pat = re.compile(r"/mod/(page|resource|folder|book|lesson)/view\.php")
            for a in main.find_all("a", href=mod_pat):
                href  = urljoin(course["url"], a["href"])
                title = a.get_text(separator=" ", strip=True) or f"{label} material"
                if href not in seen_urls and _is_lecture_link(href, title):
                    seen_urls.add(href)
                    files.append({"title": f"[{label}] {title}",
                                  "url": href, "week": label, "mime_hint": "pdf"})

    return files


# ── PHASE 2: Download selected files, upload to Supabase Storage ──────────────
def download_and_save(email: str, password: str, user_id: str, sb,
                      selections: list) -> dict:
    """
    selections = [{"title":..., "url":..., "week":..., "course_name":..., "course_url":...}, ...]
    Downloads each selected file using an authenticated Playwright session,
    uploads raw bytes to Supabase Storage bucket 'lecture-files',
    and inserts a note row with the public URL as file_url.
    Returns {"saved": N, "errors": [...]}
    """
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise ULearnError("Playwright not installed.")

    email = email.strip().lower()
    if "@" not in email:
        email = f"{email}@student.utem.edu.my"

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True,
            args=["--no-sandbox","--disable-setuid-sandbox",
                  "--disable-dev-shm-usage","--disable-gpu"],
        )
        ctx  = browser.new_context(
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
            viewport={"width": 1280, "height": 800},
        )
        page = ctx.new_page()
        try:
            result = _run_download_save(page, email, password, user_id, sb, selections)
        finally:
            password = None
            try: browser.close()
            except Exception: pass
    return result


def _pptx_to_pdf(pptx_bytes: bytes) -> bytes:
    """
    Convert PPTX bytes to PDF bytes using LibreOffice headless.
    Returns the PDF bytes, or the original PPTX bytes if conversion fails.
    """
    import subprocess, tempfile, os as _os
    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            pptx_path = _os.path.join(tmpdir, "slide.pptx")
            with open(pptx_path, "wb") as fh:
                fh.write(pptx_bytes)

            result = subprocess.run(
                ["libreoffice", "--headless", "--convert-to", "pdf",
                 "--outdir", tmpdir, pptx_path],
                capture_output=True, timeout=60,
            )
            pdf_path = _os.path.join(tmpdir, "slide.pdf")
            if _os.path.exists(pdf_path):
                with open(pdf_path, "rb") as fh:
                    pdf_bytes = fh.read()
                log.info("[PPTX→PDF] Converted %d bytes PPTX → %d bytes PDF",
                         len(pptx_bytes), len(pdf_bytes))
                return pdf_bytes
            else:
                log.warning("[PPTX→PDF] LibreOffice failed: %s", result.stderr[:200])
    except Exception as exc:
        log.warning("[PPTX→PDF] Conversion error: %s", exc)
    return pptx_bytes   # fallback: return original if conversion fails


def _get_instance_base(url: str) -> str:
    """Extract Moodle instance base: https://ulearn-1.utem.edu.my/sem2202526_ictm"""
    m = re.match(r"(https?://[^/]+/[^/]+)", url)
    return m.group(1) if m else (url.split("/mod/")[0] if "/mod/" in url else url)


def _auth_instance(page, course_url: str) -> bool:
    """
    Authenticate on a specific Moodle instance by visiting its course page.
    The cross-instance SSO completes automatically since the user is already
    signed in with Microsoft. Returns True if course page was reached.
    """
    log.info("[Save] Auth on instance via: %s", course_url)
    try:
        page.goto(course_url, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
    except Exception:
        pass

    cur = page.url
    if "course/view.php" in cur:
        return True

    try:
        page.wait_for_url("**/course/view.php**", timeout=NAV_TIMEOUT)
        cur = page.url
    except Exception:
        cur = page.url

    if "course/view.php" in cur:
        return True

    # One retry after SSO cookies may now be established
    try:
        page.goto(course_url, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
        cur = page.url
    except Exception:
        cur = page.url

    ok = "course/view.php" in cur
    if not ok:
        log.warning("[Save] Could not auth on instance (stuck at: %s)", cur)
    return ok


def _run_download_save(page, email, password, user_id, sb, selections) -> dict:
    # Authenticate on hub (ulearn.utem.edu.my)
    _auth_playwright(page, email, password)

    saved  = 0
    errors = []
    existing        = sb.table("notes").select("title").eq("user_id", user_id).execute()
    existing_titles = {r["title"] for r in (existing.data or [])}

    # Group selections by Moodle instance so SSO fires once per instance
    from collections import defaultdict as _dd
    by_instance = _dd(list)
    for sel in selections:
        base = _get_instance_base(sel.get("url", ""))
        by_instance[base].append(sel)

    log.info("[Save] %d files across %d instance(s)", len(selections), len(by_instance))

    for instance_base, instance_sels in by_instance.items():
        course_url = ""
        for sel in instance_sels:
            cu = sel.get("course_url", "")
            if cu:
                course_url = cu
                break
        if not course_url:
            course_url = instance_base + "/"

        authed = _auth_instance(page, course_url)
        if not authed:
            for sel in instance_sels:
                errors.append(f"{sel.get('title','?')}: could not authenticate on Moodle instance")
            log.warning("[Save] Skipping %d files on %s", len(instance_sels), instance_base)
            continue

        log.info("[Save] Authenticated on %s — saving %d file(s)", instance_base, len(instance_sels))

        for sel in instance_sels:
            title       = sel.get("title", "Untitled")
            url         = sel.get("url", "")
            course_name = sel.get("course_name", "Unknown Course")

            if title in existing_titles:
                log.info("[Save] Already exists, skipping: %s", title)
                continue

            try:
                # Navigate to resource page (SSO already done for this instance)
                final_url = url
                try:
                    page.goto(url, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
                    page.wait_for_timeout(400)
                    cur = page.url
                    if "pluginfile.php" in cur:
                        final_url = cur
                    else:
                        html = page.content()
                        from bs4 import BeautifulSoup as _BS
                        _soup = _BS(html, "html.parser")
                        for a in _soup.find_all("a", href=True):
                            if "pluginfile.php" in a["href"]:
                                final_url = a["href"]
                                break
                except Exception:
                    pass

                # Download bytes
                resp = page.context.request.get(final_url, timeout=NAV_TIMEOUT)
                if resp.status != 200:
                    resp = page.context.request.get(url, timeout=NAV_TIMEOUT)
                    if resp.status != 200:
                        errors.append(f"{title}: download failed (HTTP {resp.status})")
                        continue

                body  = resp.body()
                ctype = resp.headers.get("content-type", "").lower()

                # If HTML, refresh course page and retry once
                if body[:15].decode("utf-8", errors="ignore").strip().startswith("<!"):
                    try:
                        page.goto(course_url, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
                        page.wait_for_timeout(500)
                        page.goto(url, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
                        page.wait_for_timeout(400)
                        resp  = page.context.request.get(final_url, timeout=NAV_TIMEOUT)
                        body  = resp.body()
                        ctype = resp.headers.get("content-type", "").lower()
                    except Exception:
                        pass
                    if body[:15].decode("utf-8", errors="ignore").strip().startswith("<!"):
                        errors.append(f"{title}: could not download file (got HTML)")
                        continue

                # Determine file type from content-type and magic bytes
                is_pptx = ("powerpoint" in ctype or "presentation" in ctype
                           or body[0:4] == b"PK")  # ZIP magic = Office Open XML
                is_pdf  = "pdf" in ctype or body[:4] == b"%PDF"
                is_docx = "word" in ctype or "document" in ctype

                if is_pptx:
                    # Convert PPTX → PDF so the browser can display it natively
                    log.info("[Save] PPTX detected for '%s' — converting to PDF", title)
                    body = _pptx_to_pdf(body)
                    ext  = "pdf"; mime = "application/pdf"
                elif is_pdf:
                    ext = "pdf"; mime = "application/pdf"
                elif is_docx:
                    ext = "docx"; mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                else:
                    ext = "pdf"; mime = "application/pdf"

                log.info("[Save] Downloaded %d bytes (%s) for '%s'", len(body), ext, title)

                # Upload to Supabase Storage
                safe_title   = re.sub(r"[^A-Za-z0-9_\-]", "_", title)[:80]
                storage_path = f"{user_id}/{safe_title}.{ext}"
                public_url   = None
                try:
                    sb.storage.from_("lecture-files").upload(
                        path=storage_path, file=body,
                        file_options={"content-type": mime, "upsert": "true"},
                    )
                    public_url = sb.storage.from_("lecture-files").get_public_url(storage_path)
                    log.info("[Save] Stored at %s", public_url)
                except Exception as exc:
                    log.warning("[Save] Storage upload failed for '%s': %s", title, exc)

                # Extract text from bytes (PDF only; PPTX/DOCX text extraction not needed
                # since the file is stored in Supabase Storage and opened via viewer)
                content_text = ""
                if ext == "pdf":
                    try:
                        from pypdf import PdfReader as _PR
                        reader = _PR(io.BytesIO(body))
                        parts  = []
                        for pg in reader.pages[:MAX_PDF_PAGES]:
                            try: parts.append(pg.extract_text() or "")
                            except Exception: continue
                        content_text = _clean_pdf_text("\n".join(parts))[:MAX_PDF_CHARS]
                    except Exception as exc:
                        log.debug("[Save] Text extract failed for '%s': %s", title, exc)

                # Insert note row (no images_json — column was dropped)
                sb.table("notes").insert({
                    "user_id":  user_id,
                    "title":    title,
                    "subject":  course_name,
                    "content":  content_text,
                    "status":   "new",
                    "file_url": public_url,
                }).execute()

                existing_titles.add(title)
                saved += 1
                log.info("[Save] Saved '%s'", title)

            except Exception as exc:
                log.warning("[Save] Failed for '%s': %s", title, exc)
                errors.append(f"{title}: {str(exc)}")

    return {"saved": saved, "errors": errors}


def _auth_playwright(page, email: str, password: str):
    """
    Shared auth helper — identical logic to _run_scrape steps 1-5.
    Used by scan and download flows.
    """
    from playwright.sync_api import TimeoutError as PWTimeout

    # Step 1: go to OIDC endpoint
    try:
        page.goto(OIDC_URL, timeout=NAV_TIMEOUT, wait_until="domcontentloaded")
    except Exception as e:
        raise ULearnError(f"Cannot reach ULearn: {e}")

    # Step 2: wait for Microsoft login page
    try:
        page.wait_for_url("**/microsoftonline.com/**", timeout=NAV_TIMEOUT)
    except PWTimeout:
        cur = page.url
        if "login" not in cur.lower() and "ulearn" in cur.lower():
            raise ULearnError("OIDC did not redirect to Microsoft login.")

    # Step 3: email
    try:
        email_field = page.locator("input[type='email'], input[name='loginfmt']").first
        email_field.wait_for(timeout=CLICK_TIMEOUT)
        email_field.fill(email)
        next_btn = page.locator(
            "input[type='submit'], button[type='submit'], "
            "input#idSIButton9, button:has-text('Next')"
        ).first
        try:
            next_btn.click(timeout=5_000)
        except PWTimeout:
            page.keyboard.press("Enter")
    except PWTimeout:
        raise ULearnError(f"Email field not found. Page: {page.url}")

    # Step 4: password
    try:
        pass_field = page.locator("input[type='password'], input[name='passwd']").first
        pass_field.wait_for(timeout=CLICK_TIMEOUT)
        pass_field.fill(password)
        signin_btn = page.locator(
            "input[type='submit'], button[type='submit'], "
            "input#idSIButton9, button:has-text('Sign in')"
        ).first
        try:
            signin_btn.click(timeout=5_000)
        except PWTimeout:
            page.keyboard.press("Enter")
    except PWTimeout:
        body = page.content().lower()
        if any(p in body for p in ["account doesn\'t exist", "no account found"]):
            raise ULearnError(f"Account not found for {email}.")
        raise ULearnError(f"Password field not found. Page: {page.url}")

    # Step 5: handle "Stay signed in?" prompt
    try:
        page.wait_for_timeout(1500)
        stay_prompt = page.locator("#KmsiDescription, #idDiv_SAOTCS_Title, [id*='Kmsi']").first
        stay_prompt.wait_for(timeout=5_000)
        no_btn = page.locator("input#idBtn_Back, input[value='No']").first
        try:
            no_btn.click(timeout=3_000)
        except PWTimeout:
            page.locator("input#idSIButton9").first.click(timeout=3_000)
    except PWTimeout:
        pass  # prompt didn't appear

    # Step 6: wait for redirect back to ULearn
    try:
        page.wait_for_url("**/ulearn.utem.edu.my/**", timeout=NAV_TIMEOUT)
    except PWTimeout:
        cur  = page.url
        body = page.content().lower()
        mfa_phrases = [
            "verify your identity", "approve sign in", "enter the code",
            "authenticator app", "we sent a code", "verification code",
            "two-factor", "additional verification", "microsoft authenticator",
            "push notification", "security info",
        ]
        if any(p in body for p in mfa_phrases) or "common/sas" in cur.lower():
            raise ULearnError(
                "Your account requires Multi-Factor Authentication (MFA). "
                "Automated import cannot complete MFA."
            )
        if any(p in body for p in ["incorrect password", "wrong password", "password is incorrect"]):
            raise ULearnError("Incorrect Office 365 password.")
        if "microsoftonline" in cur or "login.microsoft" in cur:
            err_msg = ""
            try:
                err_msg = page.locator("#errorText, #HeadingText, .alert").first.inner_text(timeout=2000)
            except Exception:
                pass
            raise ULearnError("Microsoft login did not complete. " + (err_msg.strip() or f"Stuck at: {cur}"))
        raise ULearnError(f"Login failed — unexpected redirect to: {cur}")