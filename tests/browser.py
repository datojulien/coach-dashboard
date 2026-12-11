"""Browser regressions against the public shell, with synthetic API responses."""
import argparse
import copy
import functools
import http.server
import json
import threading
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TODAY = datetime.now(ZoneInfo("Asia/Kuala_Lumpur")).date()
EARLIEST = TODAY - timedelta(days=410)
LATER = TODAY + timedelta(days=64)
ENDPOINT = "/functions/v1/coach-portal"
SESSION = {"access_token": "fixture-token", "refresh_token": "fixture-refresh"}
VIEW_TOKEN = "trv_" + "V" * 43
REVIEW_TOKEN = "trv_" + "R" * 43


def workout(id, title, category, days_ago=0, **fields):
    day = (TODAY - timedelta(days=days_ago)).isoformat()
    return {"id": id, "title": title, "category": category, "date": day + "T06:00:00Z",
            "sets": [], "source": "Hevy", "duration_s": 2700, "review": None, **fields}


class SilentServer(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path != ENDPOINT:
            self.send_error(404)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        result = self.server.api_callback(body, self.headers.get("Authorization"))
        if result is None:
            self.close_connection = True
            return
        status, json_body = result
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(json.dumps(json_body).encode())

    def log_message(self, format, *args):
        pass


def exercise_fixture():
    return {"exercise": "Dumbbell Bench Press", "template": "bench", "index": 0, "kg": 34, "reps": 6, "rpe": 8}


def route_test_api(context):
    # WebKit handles CORS preflights outside Playwright’s interception. Route
    # synthetic responses over loopback here; the live API test verifies CORS.
    context.add_init_script("""
        const fetchFromBrowser = window.fetch.bind(window);
        window.fetch = (url, options) =>
          fetchFromBrowser(String(url).replace(
            "https://lqbvvpfvpxwmjzjdefhf.supabase.co/functions/v1/coach-portal",
            location.origin + "/functions/v1/coach-portal"
          ), options);
    """)


def check_site(browser, size, color, out, url, server):
    owner = size["width"] != 412
    context = browser.new_context(
        viewport=size, color_scheme=color, is_mobile=size["width"] < 450,
        has_touch=size["width"] < 450, timezone_id="Asia/Kuala_Lumpur",
    )
    if browser.browser_type.name == "chromium":
        context.grant_permissions(["clipboard-read", "clipboard-write"])
    else:
        context.add_init_script('Object.defineProperty(navigator, "standalone", {value: true})')
    route_test_api(context)
    page = context.new_page()
    page_errors = []
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    console_errors = []
    page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
    role = "owner" if owner else "coach"
    recent = datetime.now(ZoneInfo("Asia/Kuala_Lumpur"))
    fixtures = {
        "role": role, "fetched_at": recent.isoformat(), "history_start": EARLIEST.isoformat(),
        "history_end": TODAY.isoformat(),
        "sync": {"hevy": (recent - timedelta(minutes=5)).isoformat(),
                 "apple_latest_record": (recent - timedelta(minutes=35)).isoformat()},
        "members": [{"email": "coach@example.test", "enabled": True}] if owner else [],
        "candidates": [{"routine_id": "candidate", "title": "Pull 7.2"}] if owner else [],
        "routines": [{"routine_id": "routine-push", "title": "Push 7.1"}],
        "sessions": [
            workout("1", "Push 7.1", "coach", routine_id="routine-push", duration_s=4320,
                    apple_health={"id": "strength-apple", "average_hr_bpm": 138, "maximum_hr_bpm": 161,
                                  "active_energy_kcal": 179, "is_indoor": None},
                    sets=[{**exercise_fixture(), "kg": 20, "reps": 10, "warmup": True}, exercise_fixture()]),
            workout("2", "Full Body Circuit", "independent", sets=[exercise_fixture()]),
            workout("3", "Stair Climbing", "cardio", source="Apple Watch",
                    apple_health={"id": "cardio-apple", "average_hr_bpm": 126, "maximum_hr_bpm": 152,
                                  "active_energy_kcal": 241, "is_indoor": True}),
            workout("4", "Pull 7.1", "coach", days_ago=9),
            workout("5", "Indoor Cycling", "cardio", days_ago=10),
            workout("6", "Full Body Strength", "independent", days_ago=19),
            workout("7", "Legs 7.1", "coach", days_ago=25),
            workout("8", "Walk", "cardio", days_ago=27),
            workout("9", "Trail Run", "cardio", days_ago=43),
            workout("10", "Earliest workout", "independent", days_ago=410),
        ],
    }
    # Browser routes mock only the API. The actual stylesheet, JavaScript and service worker are served.
    mode = "normal"
    submitted = []
    view_link = {"id": "2fe67705-f3c2-414b-8406-f1b427115669", "label": "Test coach",
                 "created_at": recent.isoformat(), "can_review": False}
    review_link = {**view_link, "id": "82e1ac61-897d-4943-806f-162b468d9e06", "label": "Review link", "can_review": True}
    links_by_token = {f"Bearer {VIEW_TOKEN}": view_link, f"Bearer {REVIEW_TOKEN}": review_link}
    fixtures["view_links"] = []
    review_workout = next(s for s in fixtures["sessions"] if s["id"] == "1")

    def intercept(body, authorization):
        submitted.append(body["action"])
        if mode == "offline":
            return None

        status, result = 200, {"ok": True}
        if body["action"] == "owner_password_login":
            assert owner and not authorization
            assert body["username"] == "julien" and body["password"] == "synthetic-owner-password"
            result = SESSION
        elif body["action"] == "login":
            assert len(body["challenge"]) == 43 and body["redirect"] == url
        elif body["action"] == "exchange":
            assert body["code"] == "fixture-auth-code-abcd" and len(body["verifier"]) == 43
            result = SESSION
        elif body["action"] == "dashboard":
            if mode in ("expired", "revoked"):
                status, result = (401, {"error": "Sign in again"}) if mode == "expired" else (403, {"error": "Access not authorised"})
            else:
                result = fixtures
        elif body["action"] == "public_dashboard":
            assert not authorization
            result = {**fixtures, "role": "public", "coach_feedback": True}
        elif body["action"] == "create_view_link":
            link = review_link if body["can_review"] else view_link
            assert owner and body["label"] == link["label"]
            fixtures["view_links"].append(link)
            result = {**link, "url": url + "#view=" + (REVIEW_TOKEN if body["can_review"] else VIEW_TOKEN)}
        elif body["action"] == "revoke_view_link":
            assert owner
            fixtures["view_links"] = [link for link in fixtures["view_links"] if link["id"] != body["id"]]
        elif body["action"] == "view_dashboard":
            link = links_by_token.get(authorization)
            if link in fixtures["view_links"]:
                result = {key: fixtures[key] for key in ("history_start", "history_end", "fetched_at", "sessions", "sync", "routines")}
                result = {**result, "role": "reviewer" if link["can_review"] else "viewer"}
                if not link["can_review"]:
                    result["sessions"] = [
                        {**session, "review": {"reviewed": True} if session["review"] else None}
                        for session in result["sessions"]
                    ]
            else:
                status, result = 403, {"error": "This private view link is invalid or has been revoked."}
        elif body["action"] == "review":
            assert owner and body["id"] == review_workout["id"]
            review_workout["review"] = {"reviewed": body["reviewed"], "feedback": body["feedback"]}
        elif body["action"] in ("apple_effort", "view_apple_effort", "public_apple_effort"):
            assert body["id"] in ("strength-apple", "cardio-apple")
            strength = body["id"] == "strength-apple"
            missing = {0, *range(11, 16), *range(35, 41), 71} if strength else set()
            levels = [96, 110, 119, 134, 141, 136, 129, 149, 155, 135, 138, 150, 161, 145, 140, 128, 136, 143, 143]
            graph = []
            for minute in range(72 if strength else 45):
                index, offset = divmod(minute, 4)
                bpm = round(levels[index] + (levels[index + 1] - levels[index]) * offset / 4) + (0, 2, -2, 1)[offset]
                graph.append([minute, None if minute in missing else bpm])
            without_limits = not strength and color == "dark"
            sparse = not strength and size["width"] == 320
            result = {"graph_points": graph,
                      "zone_seconds": None if sparse else [180, 300, 1020, 1440, 600] if strength else [480, 360, 420, 420, 900],
                      "zone_lower_limits": None if without_limits else [108, 123, 138, 151],
                      "coverage_pct": 81.9 if strength else 65.6 if sparse else 95.6}
        elif body["action"] == "refresh":
            status, result = 401, {"error": "Request a new sign-in link"}
        return status, copy.deepcopy(result)

    server.api_callback = intercept
    try:
        page.goto(url + "#account")
        app = page.locator("#app")
        expect(app).to_be_hidden()
        if out and size["width"] == 390 and color == "light":
            page.screenshot(path=str(out / "training-room-login.png"))
        if owner:
            page.get_by_label("Username").fill("julien")
            page.get_by_label("Password", exact=True).fill("synthetic-owner-password")
            page.get_by_role("button", name="Sign in", exact=True).click()
        else:
            page.get_by_text("Coach email sign-in", exact=True).click()
            page.get_by_label("Coach email address").fill("coach@example.test")
            page.get_by_role("button", name="Send coach sign-in link").click()
            expect(page.get_by_role("status").filter(has_text="open the latest sign-in link")).to_be_visible()
            if browser.browser_type.name == "webkit":
                # Separate browser/PWA storage. Safari displays a pasteable PKCE callback.
                mail = browser.new_context()
                if color == "light":
                    mail.add_init_script("""Object.defineProperty(navigator, "clipboard", {value: {
                        writeText: async (text) => { window.copiedLink = text; }
                    }})""")
                else:
                    mail.add_init_script("""Object.defineProperty(navigator, "clipboard", {value: {
                        writeText: async () => { throw new Error("Clipboard unavailable"); }
                    }})""")
                mail_page = mail.new_page()
                mail_page.goto(url + "#code=fixture-auth-code-abcd")
                callback = mail_page.get_by_role("textbox", name="Link to copy into the home-screen app")
                expect(callback).to_be_visible()
                expect(callback).to_have_value(url + "#code=fixture-auth-code-abcd")
                assert mail_page.url == url + "#account"
                mail_page.get_by_role("button", name="Copy sign-in link").click()
                if color == "light":
                    expect(mail_page.get_by_text("Link copied.", exact=False)).to_be_visible()
                    assert mail_page.evaluate("window.copiedLink") == callback.input_value()
                else:
                    expect(mail_page.get_by_text("Copy the selected link", exact=False)).to_be_visible()
                    assert callback.evaluate("field => field.selectionEnd === field.value.length")
                expect(page.locator("#link-help")).to_have_js_property("open", True)
                page.get_by_label("Sign-in link", exact=True).fill(callback.input_value())
                page.get_by_role("button", name="Finish signing in").click()
                mail.close()
            else:
                page.goto(url + "#code=fixture-auth-code-abcd")
        expect(page.get_by_role("heading", name="This week")).to_be_visible()
        expect(page.get_by_text("Workout history")).to_be_visible()
        assert page.url == url + "#account"
        expect(page.get_by_role("button", name="Manage")).to_be_visible() if owner else expect(
            page.get_by_role("button", name="Manage")).to_be_hidden()
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        assert page.evaluate("matchMedia('(prefers-color-scheme: dark)').matches") == (color == "dark")
        assert page.evaluate("""async () => {
          await document.fonts.ready;
          return [...document.fonts].filter(font => font.status === 'loaded').length === 2;
        }""")
        if out and size["width"] == 390:
            page.screenshot(path=str(out / f"training-room-tracker-{color}.png"))

        picker = page.get_by_role("combobox", name="Choose month")
        picker.select_option(EARLIEST.isoformat()[:7])
        expect(page.get_by_role("button", name="Earliest workout", exact=False)).to_be_visible()
        later_month = LATER.isoformat()[:7]
        expect(picker.locator(f'option[value="{later_month}"]')).to_have_count(0)
        fixtures["sessions"].insert(0, workout("11", "Later workout", "independent", days_ago=-64))
        fixtures["history_end"] = LATER.isoformat()
        page.get_by_role("button", name="Refresh", exact=True).click()
        expect(picker.locator(f'option[value="{later_month}"]')).to_have_count(1)
        picker.select_option(later_month)
        expect(page.get_by_role("button", name="Later workout", exact=False)).to_be_visible()
        picker.select_option(TODAY.isoformat()[:7])

        assert page.locator(".week-strip > li").count() == 7
        recorded_day = page.locator("button.week-day[aria-current=date]")
        expect(recorded_day).to_have_attribute("aria-pressed", "false")
        recorded_day.click()
        expect(recorded_day).to_have_attribute("aria-pressed", "true")
        expect(page.locator(".week .workout")).to_have_count(3)
        if browser.browser_type.name == "chromium":
            page.get_by_role("button", name="Copy summary").click()
            expect(page.get_by_role("button", name="Copied", exact=True)).to_be_visible()
            copied = page.evaluate("navigator.clipboard.readText()")
            assert "Stair Climbing" in copied and "Pull 7.1" not in copied
        page.get_by_role("button", name="Cardio", exact=True).click()
        expect(page.locator(".week .workout")).to_have_count(1)
        page.get_by_role("button", name="Show full month").click()
        expect(recorded_day).to_have_attribute("aria-pressed", "false")
        expect(recorded_day).to_be_focused()
        expect(page.get_by_role("button", name="Cardio", exact=True)).to_have_attribute("aria-pressed", "true")
        page.get_by_role("button", name="All", exact=True).click()

        page.get_by_role("button", name="Push 7.1", exact=False).first.click()
        expect(page.get_by_role("heading", name="Apple Health")).to_be_visible()
        expect(page.get_by_text("138 bpm", exact=True)).to_be_visible()
        chart = page.get_by_role("img", name="Heart-rate trend", exact=False)
        expect(chart).to_have_accessible_description(
            "Shaded bands match the heart-rate zones listed below. Dashed lines connect readings across short gaps.")
        expect(chart.locator(".heart-zone-band")).to_have_count(5)
        expect(page.locator(".heart-zone-range").nth(2)).to_have_text("123–137 bpm")
        assert chart.locator('[data-zone="2"]').evaluate("el => getComputedStyle(el).fill") == (
            page.locator('.heart-zone[data-zone="2"]').evaluate("el => getComputedStyle(el).backgroundColor")
        )
        # Only the five-minute gap is bridged. The six-minute and edge gaps stay open.
        dashed = chart.locator(".heart-gap")
        expect(dashed).to_have_css("stroke-dasharray", "3px, 2px")
        assert dashed.get_attribute("d").count("M") == 1
        assert chart.locator(".heart-line:not(.heart-gap)").get_attribute("d").count("M") == 3
        expect(page.get_by_text("Heart-rate data covered 82% of the workout.")).to_be_visible()
        expect(page.get_by_role("heading", name="Dumbbell Bench Press")).to_be_visible()
        expect(page.get_by_text("Warm-up")).to_be_visible()
        expect(page.get_by_role("dialog")).to_be_visible()
        if out and size["width"] == 390 and color == "light":
            page.screenshot(path=str(out / "training-room-workout.png"))
        if out and size["width"] == 390:
            page.locator(".apple-health").screenshot(path=str(out / f"training-room-heart-zones-{color}.png"))
        if owner:
            page.get_by_label("Notes").fill("<img src=x onerror=alert(1)> Fixture review")
            page.get_by_text("Mark as reviewed").click()
            page.get_by_role("button", name="Save review").click()
            expect(page.get_by_text("Saved.", exact=True)).to_be_visible()
            expect(page.get_by_label("Notes")).to_have_value("<img src=x onerror=alert(1)> Fixture review")
        else:
            expect(page.get_by_role("button", name="Save review")).to_be_hidden()
        assert not page.locator("img[src=x]").count()
        page.get_by_role("button", name="Close workout details").click()

        page.get_by_role("button", name="Progress", exact=True).click()
        expect(page.get_by_text("Best estimated 1RM")).to_be_visible()
        expect(page.get_by_text("41 kg").first).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        if out and size["width"] == 390 and color == "light":
            page.screenshot(path=str(out / "training-room-progress.png"))
        page.get_by_role("button", name="Review", exact=True).click()
        expect(page.get_by_role("heading", name=f"Reviewed · {int(owner)}")).to_be_visible()
        if owner:
            page.get_by_role("button", name="Manage", exact=True).click()
            expect(page.get_by_role("heading", name="Routines to confirm")).to_be_visible()
            page.get_by_role("button", name="Grant access").click()
            page.get_by_label("Link label").fill(view_link["label"])
            page.get_by_role("button", name="Create private link").click()
            reveal = page.get_by_role("dialog", name="Private link")
            link = reveal.get_by_label("Link to copy")
            expect(link).to_have_value(url + "#view=" + VIEW_TOKEN)
            share_url = link.input_value()
            reveal.get_by_role("button", name="Done").click()
            expect(page.locator("#private-link-url")).to_have_value("")
            # Separate browser context with no login or browser storage.
            viewer = browser.new_context(viewport=size)
            viewer.add_init_script("""const fetchShared = window.fetch.bind(window);
              window.fetch = (url, options) => fetchShared(
                String(url).replace("https://lqbvvpfvpxwmjzjdefhf.supabase.co", location.origin), options);
            """)
            shared_page = viewer.new_page()
            shared_page.goto(share_url)
            expect(shared_page.get_by_text("Read-only access")).to_be_visible()
            expect(shared_page.get_by_role("heading", name="Workout history")).to_be_visible()
            expect(shared_page.get_by_role("button", name="Manage", exact=True)).to_be_hidden()
            shared_picker = shared_page.get_by_role("combobox", name="Choose month")
            shared_picker.select_option(EARLIEST.isoformat()[:7])
            expect(shared_page.get_by_role("button", name="Earliest workout", exact=False)).to_be_visible()
            shared_picker.select_option(later_month)
            expect(shared_page.get_by_role("button", name="Later workout", exact=False)).to_be_visible()
            shared_page.get_by_role("button", name="Progress", exact=True).click()
            expect(shared_page.get_by_role("heading", name="Training frequency")).to_be_visible()
            programmes = shared_page.get_by_role("heading", name="Training programmes").locator("..")
            expect(programmes.get_by_text("Completed", exact=False)).to_be_visible()
            expect(shared_page.get_by_text("Best estimated 1RM")).to_be_visible()
            shared_page.get_by_role("button", name="Refresh", exact=True).click()
            expect(shared_page.get_by_role("button", name="Refresh", exact=True)).to_be_enabled()
            expect(shared_page.get_by_role("button", name="Progress", exact=True)).to_have_attribute("aria-current", "page")
            shared_page.get_by_role("button", name="Review", exact=True).click()
            expect(shared_page.get_by_role("heading", name="Reviewed · 1")).to_be_visible()
            shared_page.get_by_role("button", name="Push 7.1", exact=False).first.click()
            expect(shared_page.get_by_role("img", name="Heart-rate trend", exact=False)).to_be_visible()
            expect(shared_page.get_by_role("button", name="Save review")).to_be_hidden()
            expect(shared_page.get_by_text("Fixture review", exact=False)).to_be_hidden()
            shared_page.get_by_role("button", name="Close workout details").click()
            expect(shared_page.get_by_role("button", name="Sign in", exact=True)).to_be_hidden()
            page.get_by_label("Link label").fill(review_link["label"])
            page.get_by_label("Link access").select_option("review")
            page.get_by_role("button", name="Create private link").click()
            expect(link).to_have_value(url + "#view=" + REVIEW_TOKEN)
            review_address = link.input_value()
            reveal.get_by_role("button", name="Done").click()
            reviewer = viewer.new_page()
            reviewer.goto(review_address)
            expect(reviewer.get_by_text("Coach review access")).to_be_visible()
            expect(reviewer.get_by_role("button", name="Manage", exact=True)).to_be_hidden()
            reviewer.get_by_role("button", name="Review", exact=True).click()
            reviewer.get_by_role("button", name="Push 7.1", exact=False).first.click()
            expect(reviewer.get_by_text("<img src=x onerror=alert(1)> Fixture review", exact=True)).to_be_visible()
            expect(reviewer.get_by_role("button", name="Save review")).to_be_hidden()
            page.get_by_role("button", name="Revoke link for Review link").click()
            expect(page.get_by_role("button", name="Revoke link for Review link")).to_be_hidden()
            reviewer.get_by_role("button", name="Close workout details").click()
            reviewer.get_by_role("button", name="Refresh", exact=True).click()
            expect(reviewer.get_by_text("This private view link is invalid or has been revoked.")).to_be_visible()
            expect(reviewer.get_by_role("dialog")).to_be_hidden()
            page.get_by_role("button", name="Revoke link for Test coach").click()
            expect(page.get_by_role("button", name="Revoke link for Test coach")).to_be_hidden()
            shared_page.get_by_role("button", name="Refresh", exact=True).click()
            expect(shared_page.get_by_text("This private view link is invalid or has been revoked.")).to_be_visible()
            expect(shared_page.get_by_role("heading", name="Workout history")).to_be_visible()
            expect(shared_page.get_by_role("heading", name="Coach review")).to_be_hidden()
            assert shared_page.url == url
            assert shared_page.evaluate("localStorage.length === 0")
            viewer.close()
        page.get_by_role("button", name="Tracker", exact=True).click()
        page.get_by_role("button", name="Cardio", exact=True).click()
        expect(page.get_by_role("button", name="Stair Climbing", exact=False)).to_be_visible()
        expect(page.get_by_role("button", name="Push 7.1", exact=False)).to_be_hidden()
        expect(page.get_by_text("126 bpm avg", exact=False)).to_be_visible()
        page.get_by_role("button", name="Stair Climbing", exact=False).click()
        expect(page.get_by_text("Indoor workout", exact=True)).to_be_visible()
        expect(page.get_by_text("241 kcal", exact=True)).to_be_visible()
        if size["width"] == 320:
            expect(page.get_by_role("heading", name="Heart-rate zones", exact=True)).to_be_visible()
            expect(page.locator(".heart-zone-band")).to_have_count(5)
            expect(page.locator(".heart-zone-duration")).to_have_count(0)
        else:
            expect(page.get_by_role("heading", name="Estimated time in heart-rate zones")).to_be_visible()
        if color == "dark":
            expect(page.locator(".heart-zone-band")).to_have_count(0)
            expect(page.locator(".heart-zone-range")).to_have_count(0)
        expect(page.locator(".heart-line")).to_have_count(1)
        expect(page.locator(".heart-gap")).to_have_count(0)
        if out and size["width"] == 390 and color == "light":
            page.screenshot(path=str(out / "training-room-cardio-detail.png"))
        page.get_by_role("button", name="Close workout details").click()
        page.get_by_role("button", name="Copy summary").click()
        if browser.browser_type.name == "chromium":
            expect(page.get_by_role("button", name="Copied", exact=True)).to_be_visible()
            copied = page.evaluate("navigator.clipboard.readText()")
            assert "Stair Climbing" in copied and "Push 7.1" not in copied

        reopened = context.new_page()
        reopened.goto(url + "#account")
        expect(reopened.get_by_role("heading", name="This week")).to_be_visible()
        expect(reopened.get_by_role("heading", name="Welcome back")).to_be_hidden()
        assert submitted.count("owner_password_login" if owner else "login") == 1
        reopened.close()

        if owner:
            visitor = context.new_page()
            visitor.goto(url)
            expect(visitor.get_by_text("Public training log")).to_be_visible()
            expect(visitor.locator("#login")).to_be_hidden()
            expect(visitor.get_by_role("button", name="Manage")).to_be_hidden()
            visitor.get_by_role("button", name="Push 7.1", exact=False).first.click()
            expect(visitor.get_by_role("heading", name="Dumbbell Bench Press")).to_be_visible()
            expect(visitor.get_by_role("img", name="Heart-rate trend", exact=False)).to_be_visible()
            expect(visitor.get_by_text("<img src=x onerror=alert(1)> Fixture review", exact=True)).to_be_visible()
            expect(visitor.get_by_role("button", name="Save review")).to_be_hidden()
            visitor.close()

        mode = "offline"
        page.get_by_role("button", name="Refresh", exact=True).click()
        expect(page.get_by_text("Refresh failed.", exact=False)).to_be_visible()
        page.reload()
        expect(page.get_by_text("Couldn’t open your training log.", exact=False)).to_be_visible()
        expect(page.get_by_role("heading", name="Welcome back")).to_be_hidden()
        mode = "normal"
        page.get_by_role("button", name="Try again").click()
        expect(page.get_by_role("heading", name="This week")).to_be_visible()
        mode = "expired" if owner else "revoked"
        page.get_by_role("button", name="Refresh", exact=True).click()
        expect(page.get_by_role("heading", name="Welcome back")).to_be_visible()
        expect(app).to_be_hidden()
        assert page.evaluate("!localStorage.getItem('training-room-session-v2')")
        assert page.locator("#content").text_content() == ""
        assert submitted.count("refresh") == int(owner)
        assert not page_errors, page_errors

        manifest = page.request.get(url + "manifest.webmanifest").json()
        assert manifest["display"] == "standalone"
        assert manifest["theme_color"] == "#223bbf"
        assert {icon["src"]: icon["purpose"] for icon in manifest["icons"]} == {
            "track-club-192.png": "any", "track-club-512.png": "any maskable",
        }
        assert page.locator('link[rel="apple-touch-icon"]').get_attribute("href") == "track-club-180.png"
        for size_px in (48, 180, 192, 512):
            path = f"track-club-{size_px}.png"
            resource = page.request.get(url + path)
            assert resource.ok and resource.body()[16:24] == size_px.to_bytes(4, "big") * 2
        assert page.evaluate("""async () => {
          if (!('serviceWorker' in navigator)) return false;
          await navigator.serviceWorker.ready;
          const entries = (await Promise.all((await caches.keys()).map(async key => (await caches.open(key)).keys()))).flat();
          return entries.length === 13 && entries.every(entry =>
            entry.url.startsWith(location.origin) && !entry.url.includes('?') && !entry.url.includes('/functions/'));
        }""")
        if browser.browser_type.name == "chromium":
            errors = context.new_cdp_session(page).send("Page.getInstallabilityErrors").get("installabilityErrors")
            assert not errors, errors
    except AssertionError as error:
        raise AssertionError(f"{error}\nBrowser errors: {page_errors + console_errors}; requested: {submitted}\n"
                             f"Login status: {page.locator('#login-message').text_content()}") from error
    finally:
        context.close()


def check_install_help(browser, device, url, screenshots, server):
    ios = "iPhone" in device["user_agent"]
    server.api_callback = lambda body, token: (
        (200, {"role": "reviewer" if token else "public", "sessions": [], "fetched_at": datetime.now().isoformat()})
        if body.get("action") == "public_dashboard" or (body.get("action") == "view_dashboard" and token == f"Bearer {REVIEW_TOKEN}")
        else (403, {"error": "Access not authorised"})
    )
    context = browser.new_context(**device, service_workers="block")
    try:
        route_test_api(context)
        page = context.new_page()
        page.goto(url + "#account")
        expect(page.get_by_label("Username")).to_be_visible()
        expect(page.get_by_role("dialog", name="Add to Home Screen")).to_be_hidden()
        expect(page.get_by_role("button", name="How to install Training Room")).to_be_hidden()
        page.goto(url)
        guide = page.get_by_role("dialog", name="Add to Home Screen")
        expect(guide).to_be_visible()
        if ios:
            expect(guide).to_contain_text("Open as Web App")
            if screenshots:
                page.screenshot(path=screenshots / "install-guide-iphone.png")
        else:
            expect(guide).to_contain_text("Chrome")
            page.evaluate("""() => {
              const event = new Event('beforeinstallprompt', { cancelable: true });
              event.prompt = async () => { window.requestedInstall = true; };
              event.userChoice = Promise.resolve({ outcome: 'dismissed' });
              dispatchEvent(event);
            }""")
            guide.get_by_role("button", name="Install app").click()
            assert page.evaluate("window.requestedInstall")
            expect(guide.get_by_role("button", name="Install app")).to_be_hidden()
        guide.get_by_role("button", name="Done").click()
        expect(guide).to_be_hidden()
        expect(page.get_by_text("Public training log")).to_be_visible()
        expect(page.locator("#login")).to_be_hidden()
        page.reload()
        opener = page.get_by_role("button", name="How to install")
        expect(opener).to_be_visible()
        expect(guide).to_be_hidden()
        opener.click()
        expect(guide).to_be_visible()
        page.keyboard.press("Escape")
        expect(guide).to_be_hidden()
        expect(opener).to_be_focused()

        page.goto(url + "#view=" + REVIEW_TOKEN)
        expect(guide).to_be_visible()
        if ios:
            expect(guide.get_by_text("Turn off")).to_be_visible()
        else:
            expect(guide.get_by_text("Create shortcut", exact=True)).to_be_visible()
        expect(guide.get_by_text("approved email")).to_be_hidden()
        if not ios:
            page.evaluate("dispatchEvent(new Event('beforeinstallprompt', {cancelable: true}))")
            expect(guide.get_by_role("button", name="Install app")).to_be_hidden()
        guide.get_by_role("button", name="Done").click()
        expect(page.get_by_text("Coach review access")).to_be_visible()
        page.reload()
        expect(page.get_by_text("Coach review access")).to_be_visible()
        expect(guide).to_be_hidden()
    finally:
        context.close()

    context = browser.new_context(**device, service_workers="block")
    try:
        route_test_api(context)
        page = context.new_page()
        page.goto(url + "#error=expired")
        expect(page.get_by_role("status").filter(has_text="expired")).to_be_visible()
        expect(page.locator("#install-guide")).to_be_hidden()
        context.add_init_script('Object.defineProperty(navigator, "standalone", {value: true})')
        page.goto(url)
        expect(page.get_by_text("Public training log")).to_be_visible()
        expect(page.locator("#login")).to_be_hidden()
        expect(page.get_by_role("button", name="How to install")).to_be_hidden()
        expect(page.locator("#install-guide")).to_be_hidden()
    finally:
        context.close()


def check_public_notifications(browser, url, server):
    server.api_callback = lambda body, token: (
        (200, {"role": "public", "sessions": [], "fetched_at": datetime.now().isoformat()})
        if body.get("action") == "public_dashboard" and token is None
        else (403, {"error": "Access not authorised"})
    )
    context = browser.new_context()
    try:
        route_test_api(context)
        context.add_init_script("""
          const fetchAPI = window.fetch.bind(window);
          window.fetch = (url, options) => fetchAPI(String(url).replace(
            'https://lqbvvpfvpxwmjzjdefhf.supabase.co/functions/v1/training-room-push',
            location.origin + '/__push_fixture__'
          ), options);
          Notification.requestPermission = async () => 'granted';
          let subscription = null;
          Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get() {
            return {
              getSubscription: async () => subscription,
              subscribe: async (options) => {
                if (!options.userVisibleOnly || options.applicationServerKey.length !== 65) throw Error('Invalid push options');
                subscription = {
                  toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/mock', keys: {} }),
                  unsubscribe: async () => { subscription = null; return true; },
                };
                return subscription;
              },
            };
          }});
        """)
        page = context.new_page()
        actions = []

        def push_api(route):
            if route.request.method == "GET":
                route.fulfill(json={"publicKey": "B" + "A" * 86})
                return
            actions.append(route.request.post_data_json["action"])
            route.fulfill(json={"ok": True})

        page.route("**/__push_fixture__", push_api)
        page.goto(url)
        page.get_by_role("button", name="Enable workout alerts").click()
        expect(page.get_by_text("Workout alerts are on.")).to_be_visible()
        page.get_by_role("button", name="Turn off workout alerts").click()
        expect(page.get_by_text("Workout alerts are off.")).to_be_visible()
        assert actions == ["subscribe", "unsubscribe"]
    finally:
        context.close()


def check_owner_password_setup(browser, url, server):
    code = "11111111-2a08-4a00-8acb-111111111111"
    password = "synthetic-owner-password"
    actions = []

    def intercept(body, token):
        assert not token
        actions.append(body["action"])
        if body["action"] == "owner_recovery":
            assert body["email"] == "owner@example.test" and len(body["challenge"]) == 43
            return 200, {"ok": True}
        if body["action"] == "owner_password_setup":
            assert body["code"] == code and len(body["verifier"]) == 43 and body["password"] == password
            return 200, {"username": "julien"}
        return 401, {"error": "Check your username and password."}

    server.api_callback = intercept
    with browser.new_context() as context, browser.new_context() as email_context:
        route_test_api(context)
        context.add_init_script('Object.defineProperty(navigator, "standalone", {value: true})')
        page = context.new_page()
        page.goto(url + "#account")
        page.get_by_label("Username").fill("julien")
        page.get_by_label("Password", exact=True).fill("incorrect")
        page.get_by_role("button", name="Sign in", exact=True).click()
        expect(page.get_by_text("Check your username and password.")).to_be_visible()
        expect(page.get_by_label("Password", exact=True)).to_have_value("")
        page.get_by_text("Set up or reset the owner password", exact=True).click()
        page.get_by_label("Owner email address").fill("owner@example.test")
        page.get_by_role("button", name="Send owner setup link").click()
        expect(page.get_by_text("open the latest sign-in link", exact=False)).to_be_visible()
        callback = url + "#code=" + code
        mail = email_context.new_page()
        mail.goto(callback)
        expect(mail.get_by_role("textbox", name="Link to copy into the home-screen app")).to_have_value(callback)
        expect(mail.get_by_label("New password", exact=True)).to_be_hidden()
        page.get_by_label("Sign-in link", exact=True).fill(callback)
        page.get_by_role("button", name="Finish signing in").click()
        expect(page.get_by_role("heading", name="Choose your owner password")).to_be_visible()
        page.get_by_label("New password", exact=True).fill(password)
        page.get_by_label("Confirm new password").fill(password)
        page.get_by_role("button", name="Save owner password").click()
        expect(page.get_by_text("Password saved.", exact=False)).to_be_visible()
        expect(page.get_by_label("Username")).to_have_value("julien")
        assert actions == ["owner_password_login", "owner_recovery", "owner_password_setup"]
        assert page.evaluate("localStorage.length === 0")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--screenshots", type=Path)
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    handler = functools.partial(SilentServer, directory=ROOT / "docs")
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as browsers:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/"
        for engine, device in (("webkit", "iPhone 15"), ("chromium", "Pixel 7")):
            with getattr(browsers, engine).launch() as browser:
                check_install_help(browser, browsers.devices[device], url, args.screenshots, server)
                print(f"PASS {engine} mobile install guide")
                check_owner_password_setup(browser, url, server)
                print(f"PASS {engine} owner setup and password sign-in validation")
                if engine == "chromium":
                    check_public_notifications(browser, url, server)
                    print("PASS public workout alert opt-in and opt-out")
        for engine, width, height, color in (
            ("webkit", 390, 844, "light"), ("webkit", 390, 844, "dark"),
            ("webkit", 320, 700, "light"), ("chromium", 412, 915, "dark"), ("chromium", 1366, 900, "light"),
        ):
            browser = getattr(browsers, engine).launch()
            try:
                check_site(browser, {"width": width, "height": height}, color, args.screenshots, url, server)
                print(f"PASS {engine} {width}×{height} {color}")
            finally:
                browser.close()


if __name__ == "__main__":
    main()
