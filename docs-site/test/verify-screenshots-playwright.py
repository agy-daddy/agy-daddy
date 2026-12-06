#!/usr/bin/env python3
"""Playwright regression test for screenshot aspect ratios & medium-zoom on mobile/desktop."""

import os
import signal
import subprocess
import sys
import time
import urllib.request
from playwright.sync_api import sync_playwright

DOCS_SITE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PORT = int(os.environ.get("DOCS_TEST_PORT", "4179"))
BASE_URL = f"http://127.0.0.1:{PORT}/agy-daddy"

EXPECTED_SCREENSHOTS = {
    "topbar-and-popover.png",
    "discover-marketplace.png",
    "customizations-center.png",
    "right-sidebar-git-review.png",
    "right-sidebar-external-agent.png",
    "settings-center.png",
    "chat-nav-and-composer.png",
    "sidebar-and-pet.png",
    "pc-web-workbench.png",
    "mobile-remote-pwa.png",
}

PAGES = [
    "/",
    "/zh/",
    "/guide/installation",
    "/zh/guide/installation",
    "/guide/plugins",
    "/zh/guide/plugins",
    "/guide/remote-and-web",
    "/zh/guide/remote-and-web",
    "/dev/host-apis",
    "/zh/dev/host-apis",
]

ZOOM_TARGETS_BY_PAGE = {
    "/": [
        "topbar-and-popover.png",
        "discover-marketplace.png",
        "pc-web-workbench.png",
        "mobile-remote-pwa.png",
    ],
    "/guide/installation": ["discover-marketplace.png"],
    "/guide/remote-and-web": ["pc-web-workbench.png", "mobile-remote-pwa.png"],
}


def wait_for_server(url: str, timeout: float = 20.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Preview server did not start at {url} within {timeout}s")


def main() -> int:
    dist_dir = os.path.join(DOCS_SITE_DIR, ".vitepress", "dist")
    if not os.path.isdir(dist_dir):
        print(f"Missing build output at {dist_dir}; run `npm run docs:build` first.", file=sys.stderr)
        return 1

    proc = subprocess.Popen(
        ["npx", "vitepress", "preview", "--port", str(PORT), "--host", "127.0.0.1"],
        cwd=DOCS_SITE_DIR,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    failures: list[str] = []
    seen_files: set[str] = set()

    try:
        wait_for_server(f"{BASE_URL}/")
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for vp_name, vp in [
                ("mobile_390x844", {"width": 390, "height": 844}),
                ("desktop_1280x800", {"width": 1280, "height": 800}),
            ]:
                context = browser.new_context(viewport=vp)
                page = context.new_page()
                page.add_init_script("localStorage.setItem('agy_docs_lang', 'en');")

                for path in PAGES:
                    page.goto(f"{BASE_URL}{path}", wait_until="networkidle")
                    imgs = page.locator("img[src*='/screenshots/']")
                    count = imgs.count()
                    assert count > 0, f"Expected screenshots on {path}"

                    for i in range(count):
                        img = imgs.nth(i)
                        img.scroll_into_view_if_needed()
                        page.wait_for_timeout(80)
                        info = img.evaluate(
                            """(el) => {
                                const r = el.getBoundingClientRect();
                                const natR = el.naturalWidth / el.naturalHeight;
                                const renR = r.width / r.height;
                                const diff = Math.abs(renR - natR) / natR;
                                return {
                                    src: el.getAttribute('src') || '',
                                    natW: el.naturalWidth,
                                    natH: el.naturalHeight,
                                    renW: Math.round(r.width * 10) / 10,
                                    renH: Math.round(r.height * 10) / 10,
                                    diff,
                                    overflowX: r.right > window.innerWidth + 0.5 || r.left < -0.5
                                };
                            }"""
                        )
                        fname = os.path.basename(info["src"])
                        seen_files.add(fname)
                        if info["natW"] == 0 or info["natH"] == 0:
                            failures.append(f"[{vp_name}] {path} {fname}: image failed to load")
                        elif info["diff"] > 0.02 or info["overflowX"]:
                            failures.append(
                                f"[{vp_name}] {path} {fname}: nat={info['natW']}x{info['natH']} "
                                f"ren={info['renW']}x{info['renH']} diff={info['diff']:.4f} overflowX={info['overflowX']}"
                            )

                        zoom_targets = ZOOM_TARGETS_BY_PAGE.get(path, [])
                        if fname in zoom_targets:
                            img.click()
                            page.wait_for_selector(".medium-zoom-image--opened", timeout=2000)
                            page.wait_for_timeout(350)
                            zinfo = page.evaluate(
                                """() => {
                                    const el = document.querySelector('.medium-zoom-image--opened');
                                    if (!el) return null;
                                    const r = el.getBoundingClientRect();
                                    const natR = el.naturalWidth / el.naturalHeight;
                                    const renR = r.width / r.height;
                                    const diff = Math.abs(renR - natR) / natR;
                                    return {
                                        renW: Math.round(r.width * 10) / 10,
                                        renH: Math.round(r.height * 10) / 10,
                                        diff,
                                        outOfViewport: r.left < -0.5 || r.top < -0.5 || r.right > window.innerWidth + 0.5 || r.bottom > window.innerHeight + 0.5
                                    };
                                }"""
                            )
                            if not zinfo:
                                failures.append(f"[{vp_name}] {path} {fname}: zoom overlay did not open")
                            elif zinfo["diff"] > 0.02 or zinfo["outOfViewport"]:
                                failures.append(
                                    f"[{vp_name}] ZOOM {path} {fname}: zoomRen={zinfo['renW']}x{zinfo['renH']} "
                                    f"diff={zinfo['diff']:.4f} outOfViewport={zinfo['outOfViewport']}"
                                )
                            page.keyboard.press("Escape")
                            page.wait_for_timeout(250)

                context.close()
            browser.close()
    finally:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        except Exception:
            pass

    missing = EXPECTED_SCREENSHOTS - seen_files
    if missing:
        failures.append(f"Missing expected screenshots: {sorted(missing)}")

    if failures:
        print("FAILURES:\n" + "\n".join(failures), file=sys.stderr)
        return 1

    print(
        f"PASS: Verified {len(seen_files)} unique screenshots across {len(PAGES)} pages "
        f"(mobile 390x844 + desktop 1280x800, normal + medium-zoom, max diff <= 0.02, 0 overflow)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
