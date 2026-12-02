#!/usr/bin/env python3
import argparse
import json
import math
import os
import re
import sys
import time

try:
    import gi
    gi.require_version("Gtk", "3.0")
    gi.require_version("Gdk", "3.0")
    from gi.repository import Gtk, Gdk, GLib
    import cairo
except Exception as exc:
    sys.stderr.write(f"GTK3 overlay unavailable: {exc}\n")
    sys.exit(2)


def emit_event(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def parse_hex_rgba(hex_str, default=(0.0, 0.0, 0.0, 0.0)):
    if not isinstance(hex_str, str):
        return default
    s = hex_str.strip()
    if not s.startswith("#"):
        return default
    h = s[1:]
    try:
        if len(h) == 6:
            return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0, 1.0)
        if len(h) == 8:
            return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0, int(h[6:8], 16) / 255.0)
    except ValueError:
        pass
    return default


def draw_svg_path(cr, d_str):
    tokens = re.findall(r"[MLHVCSQTAZmlhvcsqtaz]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?", d_str or "")
    idx = 0
    cx = cy = sx = sy = 0.0
    last_cmd = ""

    def has_num():
        return idx < len(tokens) and not re.match(r"^[MLHVCSQTAZmlhvcsqtaz]$", tokens[idx])

    def next_num():
        nonlocal idx
        v = float(tokens[idx])
        idx += 1
        return v

    while idx < len(tokens):
        tok = tokens[idx]
        if re.match(r"^[MLHVCSQTAZmlhvcsqtaz]$", tok):
            last_cmd = tok
            idx += 1
        elif not last_cmd:
            idx += 1
            continue

        rel = last_cmd.islower()
        cmd = last_cmd.upper()
        if cmd == "M":
            first = True
            while has_num():
                x = next_num() + (cx if rel else 0.0)
                y = next_num() + (cy if rel else 0.0)
                if first:
                    cr.move_to(x, y)
                    sx, sy = x, y
                    first = False
                else:
                    cr.line_to(x, y)
                cx, cy = x, y
            last_cmd = "l" if rel else "L"
        elif cmd == "L":
            while has_num():
                x = next_num() + (cx if rel else 0.0)
                y = next_num() + (cy if rel else 0.0)
                cr.line_to(x, y)
                cx, cy = x, y
        elif cmd == "H":
            while has_num():
                x = next_num() + (cx if rel else 0.0)
                cr.line_to(x, cy)
                cx = x
        elif cmd == "V":
            while has_num():
                y = next_num() + (cy if rel else 0.0)
                cr.line_to(cx, y)
                cy = y
        elif cmd == "C":
            while has_num():
                x1 = next_num() + (cx if rel else 0.0)
                y1 = next_num() + (cy if rel else 0.0)
                x2 = next_num() + (cx if rel else 0.0)
                y2 = next_num() + (cy if rel else 0.0)
                x = next_num() + (cx if rel else 0.0)
                y = next_num() + (cy if rel else 0.0)
                cr.curve_to(x1, y1, x2, y2, x, y)
                cx, cy = x, y
        elif cmd == "Q":
            while has_num():
                x1 = next_num() + (cx if rel else 0.0)
                y1 = next_num() + (cy if rel else 0.0)
                x = next_num() + (cx if rel else 0.0)
                y = next_num() + (cy if rel else 0.0)
                cr.curve_to(
                    cx + (2.0 / 3.0) * (x1 - cx),
                    cy + (2.0 / 3.0) * (y1 - cy),
                    x + (2.0 / 3.0) * (x1 - x),
                    y + (2.0 / 3.0) * (y1 - y),
                    x,
                    y,
                )
                cx, cy = x, y
        elif cmd == "Z":
            cr.close_path()
            cx, cy = sx, sy
            last_cmd = ""
        else:
            if has_num():
                next_num()
            else:
                last_cmd = ""


def point_in_rect(x, y, rect):
    if not rect:
        return False
    rx, ry, rw, rh = rect
    return rx <= x <= rx + rw and ry <= y <= ry + rh


def truncate_text_to_width(cr, text, max_w):
    s = str(text or "").strip()
    if not s:
        return ""
    if cr.text_extents(s).width <= max_w:
        return s
    out = ""
    for ch in s:
        if cr.text_extents(out + ch + "…").width > max_w:
            return (out + "…") if out else "…"
        out += ch
    return out


def wrap_two_lines(cr, text, max_w):
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if not s or max_w <= 8:
        return []
    lines = []
    cur = ""
    idx = 0
    while idx < len(s):
        ch = s[idx]
        if cr.text_extents(cur + ch).width <= max_w:
            cur += ch
            idx += 1
        else:
            if len(lines) == 0:
                lines.append(cur or ch)
                cur = "" if cur else ""
                if not cur and lines[-1] == ch:
                    idx += 1
            else:
                trimmed = cur
                while trimmed and cr.text_extents(trimmed + "…").width > max_w:
                    trimmed = trimmed[:-1]
                lines.append(trimmed + "…")
                return lines[:2]
    if cur:
        lines.append(cur)
    return lines[:2]


class OverlayWindowItem:
    def __init__(self, window_id, bounds, visible):
        self.window_id = window_id
        self.scene = None
        self.state = {}
        self.hit_rect = (30, 30, 140, 120)
        self.bubble_rect = None
        self.dismiss_rect = None
        self.prev_rect = None
        self.next_rect = None
        self.win = Gtk.Window(type=Gtk.WindowType.TOPLEVEL)
        screen = self.win.get_screen()
        visual = screen.get_rgba_visual() if screen else None
        if visual is None:
            raise RuntimeError("RGBA visual unsupported")
        self.win.set_visual(visual)
        self.win.set_app_paintable(True)
        self.win.set_decorated(False)
        self.win.set_keep_above(True)
        self.win.set_skip_taskbar_hint(True)
        self.win.set_accept_focus(False)
        self.win.set_default_size(int(bounds.get("width", 220)), int(bounds.get("height", 200)))
        self.win.move(int(bounds.get("x", 100)), int(bounds.get("y", 100)))

        self.area = Gtk.DrawingArea()
        self.area.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
        self.area.connect("draw", self.on_draw)
        self.area.connect("button-press-event", self.on_button_press)
        self.win.add(self.area)
        if visible:
            self.win.show_all()
            self.update_input_shape()

    def update_input_shape(self):
        rects = [cairo.RectangleInt(*[int(v) for v in self.hit_rect])]
        if self.bubble_rect:
            rects.append(cairo.RectangleInt(*[int(v) for v in self.bubble_rect]))
        region = cairo.Region(rects)
        self.win.input_shape_combine_region(region)

    def on_button_press(self, _w, event):
        bubble = self.state.get("bubble")
        if bubble:
            bid = bubble.get("id", "")
            if point_in_rect(event.x, event.y, self.dismiss_rect):
                emit_event({"type": "interaction", "windowId": self.window_id, "eventType": "bubble-dismiss", "bubbleId": bid})
                return True
            if point_in_rect(event.x, event.y, self.prev_rect):
                emit_event({"type": "interaction", "windowId": self.window_id, "eventType": "bubble-prev", "bubbleId": bid})
                return True
            if point_in_rect(event.x, event.y, self.next_rect):
                emit_event({"type": "interaction", "windowId": self.window_id, "eventType": "bubble-next", "bubbleId": bid})
                return True
            if point_in_rect(event.x, event.y, self.bubble_rect):
                emit_event({"type": "interaction", "windowId": self.window_id, "eventType": "bubble-click", "bubbleId": bid})
                return True
        if event.button == 1:
            if event.type == Gdk.EventType._2BUTTON_PRESS:
                emit_event({"type": "interaction", "windowId": self.window_id, "eventType": "pet-double-click"})
            elif event.type == Gdk.EventType.BUTTON_PRESS:
                emit_event({"type": "interaction", "windowId": self.window_id, "eventType": "pet-click"})
        return True

    def on_draw(self, widget, cr):
        cr.set_operator(cairo.OPERATOR_SOURCE)
        cr.set_source_rgba(0, 0, 0, 0)
        cr.paint()
        cr.set_operator(cairo.OPERATOR_OVER)

        alloc = widget.get_allocation()
        if not self.scene:
            return False

        vb = self.scene.get("viewBox", {})
        vb_w = max(1.0, float(vb.get("width", 160)))
        vb_h = max(1.0, float(vb.get("height", 160)))
        bubble = self.state.get("bubble")
        bubble_total = max(1, int((bubble or {}).get("total") or 1))
        has_pager = bool(bubble and bubble_total > 1)
        card_h = 88.0 if has_pager else 70.0
        bubble_h = (card_h + 8.0) if bubble else 0.0
        footer = self.state.get("footer")
        has_footer = bool(isinstance(footer, dict) and str(footer.get("primary") or "").strip())
        has_footer_sec = bool(has_footer and str(footer.get("secondary") or "").strip())
        footer_card_h = 38.0 if has_footer_sec else 22.0
        footer_h = (footer_card_h + 10.0) if has_footer else 0.0
        avail_w = float(alloc.width)
        avail_h = max(48.0, float(alloc.height) - bubble_h - footer_h)
        scale = min(avail_w / vb_w, avail_h / vb_h)
        ox = (avail_w - vb_w * scale) / 2.0
        oy = bubble_h + (avail_h - vb_h * scale) / 2.0

        hb = self.scene.get("hitBox", {})
        self.hit_rect = (
            ox + float(hb.get("x", 20)) * scale,
            oy + float(hb.get("y", 20)) * scale,
            max(16.0, float(hb.get("width", 120)) * scale),
            max(16.0, float(hb.get("height", 120)) * scale),
        )

        cr.save()
        cr.translate(ox, oy)
        cr.scale(scale, scale)
        now = time.monotonic()
        sf = float(self.state.get("speedFactor", 1.0) or 1.0)
        for layer in self.scene.get("layers", []):
            cr.save()
            motion = layer.get("motion") or {}
            ty = float(motion.get("bobAmpY", 0) or 0) * math.sin(2 * math.pi * float(motion.get("bobFreqHz", 0) or 0) * sf * now)
            cr.translate(0, ty)
            kind = layer.get("kind")
            if kind == "path" and layer.get("d"):
                cr.new_path()
                draw_svg_path(cr, layer["d"])
            elif kind == "circle":
                cr.arc(float(layer.get("cx", 0)), float(layer.get("cy", 0)), float(layer.get("r", 10)), 0, 2 * math.pi)
            if layer.get("fill") and layer.get("fill") != "none":
                cr.set_source_rgba(*parse_hex_rgba(layer["fill"]))
                cr.fill_preserve()
            if layer.get("stroke") and layer.get("stroke") != "none":
                cr.set_source_rgba(*parse_hex_rgba(layer["stroke"]))
                cr.set_line_width(float(layer.get("strokeWidth", 1.5)))
                cr.stroke()
            cr.new_path()
            cr.restore()
        cr.restore()

        if bubble:
            total = max(1, int(bubble.get("total") or 1))
            idx = min(max(0, int(bubble.get("index") or 0)), total - 1)
            show_pager = total > 1
            is_important = bool(bubble.get("important")) or bubble.get("kind") == "approval"
            bx, by, bw, bh = 6, 4, max(120, int(avail_w - 12)), int(card_h)
            self.bubble_rect = (bx, by, bw, bh)

            cr.set_source_rgba(0.08, 0.09, 0.13, 0.94)
            cr.rectangle(bx, by, bw, bh)
            cr.fill()
            if is_important:
                cr.set_source_rgba(0.94, 0.27, 0.27, 1.0)
                cr.rectangle(bx, by, 3, bh)
                cr.fill()
                cr.set_source_rgba(0.92, 0.70, 0.03, 0.9)
            elif bubble.get("kind") == "error":
                cr.set_source_rgba(0.94, 0.27, 0.27, 0.9)
            else:
                cr.set_source_rgba(0.65, 0.55, 0.98, 0.75)
            cr.set_line_width(1.25)
            cr.rectangle(bx, by, bw, bh)
            cr.stroke()

            tag_x = bx + 10
            if is_important:
                cr.set_source_rgba(0.94, 0.27, 0.27, 1.0)
                cr.rectangle(tag_x, by + 5, 30, 15)
                cr.fill()
                cr.set_source_rgba(1, 1, 1, 1)
                cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
                cr.set_font_size(9)
                cr.move_to(tag_x + 5, by + 16)
                cr.show_text("重要")
                tag_x += 34

            badge = str(bubble.get("badge") or "").strip()
            if badge:
                cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
                cr.set_font_size(9)
                max_badge_w = max(20, (bx + bw - 46) - tag_x)
                b_txt = truncate_text_to_width(cr, badge, max_badge_w)
                if bubble.get("kind") == "approval":
                    cr.set_source_rgba(0.98, 0.80, 0.08, 1.0)
                elif bubble.get("kind") == "error":
                    cr.set_source_rgba(0.97, 0.44, 0.44, 1.0)
                else:
                    cr.set_source_rgba(0.77, 0.71, 0.99, 1.0)
                cr.move_to(tag_x, by + 16)
                cr.show_text(b_txt)

            if bubble.get("dismissible", True) is not False:
                dx, dy, dw, dh = bx + bw - 42, by + 5, 34, 16
                self.dismiss_rect = (dx - 2, dy - 2, dw + 4, dh + 4)
                cr.set_source_rgba(1, 1, 1, 0.1)
                cr.rectangle(dx, dy, dw, dh)
                cr.fill()
                cr.set_source_rgba(0.88, 0.88, 0.91, 1.0)
                cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
                cr.set_font_size(9)
                cr.move_to(dx + 7, dy + 11.5)
                cr.show_text("忽略")
            else:
                self.dismiss_rect = None

            cr.set_source_rgba(1, 1, 1, 1)
            cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
            cr.set_font_size(11)
            cr.move_to(bx + 10, by + 33)
            cr.show_text(truncate_text_to_width(cr, bubble.get("title", ""), bw - 20))

            cr.set_source_rgba(0.82, 0.82, 0.85, 1)
            cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
            cr.set_font_size(10)
            sub_lines = wrap_two_lines(cr, bubble.get("subtitle", ""), bw - 20)
            for li, line_txt in enumerate(sub_lines):
                cr.move_to(bx + 10, by + 48 + li * 13)
                cr.show_text(line_txt)

            if show_pager:
                py = by + bh - 19
                px = bx + bw - 82
                nx = bx + bw - 26
                self.prev_rect = (px - 2, py - 2, 22, 19)
                self.next_rect = (nx - 2, py - 2, 22, 19)
                cr.set_source_rgba(1, 1, 1, 0.1)
                cr.rectangle(px, py, 18, 15)
                cr.rectangle(nx, py, 18, 15)
                cr.fill()
                cr.set_source_rgba(0.9, 0.9, 0.94, 1)
                cr.set_font_size(10)
                cr.move_to(px + 6, py + 11)
                cr.show_text("‹")
                cr.move_to(nx + 6, py + 11)
                cr.show_text("›")
                cr.set_source_rgba(0.72, 0.72, 0.76, 1)
                cr.set_font_size(9.5)
                cr.move_to(bx + bw - 56, py + 11)
                cr.show_text(f"{idx + 1}/{total}")
            else:
                self.prev_rect = None
                self.next_rect = None
        else:
            self.bubble_rect = None
            self.dismiss_rect = None
            self.prev_rect = None
            self.next_rect = None

        if has_footer:
            is_active = str(footer.get("tone") or "") == "active"
            primary_str = str(footer.get("primary") or "")
            sec_str = str(footer.get("secondary") or "")
            dot_size = 5.5
            dot_gap = 5.0

            cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
            cr.set_font_size(10.5)
            p_ext = cr.text_extents(primary_str)
            s_w = 0.0
            if has_footer_sec:
                cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
                cr.set_font_size(9.5)
                s_w = cr.text_extents(sec_str).width

            max_fw = max(132.0, avail_w - 16.0)
            min_fw = min(max_fw, 132.0)
            fw = min(max_fw, max(min_fw, p_ext.width + dot_size + dot_gap + 22.0, s_w + 28.0))
            fh = footer_card_h
            fx = (avail_w - fw) / 2.0
            fy = max(0.0, float(alloc.height) - fh - 6.0)

            rad = 11.0
            cr.new_sub_path()
            cr.arc(fx + fw - rad, fy + rad, rad, -math.pi / 2.0, 0.0)
            cr.arc(fx + fw - rad, fy + fh - rad, rad, 0.0, math.pi / 2.0)
            cr.arc(fx + rad, fy + fh - rad, rad, math.pi / 2.0, math.pi)
            cr.arc(fx + rad, fy + rad, rad, math.pi, 3.0 * math.pi / 2.0)
            cr.close_path()

            pat = cairo.LinearGradient(fx, fy, fx, fy + fh)
            pat.add_color_stop_rgba(0.0, 0.14, 0.15, 0.22, 0.92)
            pat.add_color_stop_rgba(1.0, 0.08, 0.09, 0.14, 0.94)
            cr.set_source(pat)
            cr.fill_preserve()

            if is_active:
                cr.set_source_rgba(0.65, 0.55, 0.98, 0.38)
            else:
                cr.set_source_rgba(1.0, 1.0, 1.0, 0.14)
            cr.set_line_width(0.9)
            cr.stroke()

            cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
            cr.set_font_size(10.5)
            max_txt_w = max(36.0, fw - 20.0 - dot_size - dot_gap)
            p_txt = truncate_text_to_width(cr, primary_str, max_txt_w)
            p_drawn_w = cr.text_extents(p_txt).width
            row1_w = dot_size + dot_gap + p_drawn_w
            row1_x = fx + (fw - row1_w) / 2.0
            dot_cy = fy + (11.5 if has_footer_sec else 11.0)
            if is_active:
                cr.set_source_rgba(0.20, 0.83, 0.60, 0.28)
                cr.arc(row1_x + dot_size / 2.0, dot_cy, dot_size / 2.0 + 2.0, 0, 2 * math.pi)
                cr.fill()
                cr.set_source_rgba(0.20, 0.83, 0.60, 1.0)
            else:
                cr.set_source_rgba(0.58, 0.64, 0.72, 0.75)
            cr.arc(row1_x + dot_size / 2.0, dot_cy, dot_size / 2.0, 0, 2 * math.pi)
            cr.fill()

            cr.set_source_rgba(0.96, 0.97, 0.99, 0.98)
            cr.move_to(row1_x + dot_size + dot_gap, fy + (15.0 if has_footer_sec else 14.5))
            cr.show_text(p_txt)

            if has_footer_sec:
                cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
                cr.set_font_size(9.5)
                parts = sec_str.split(" · ", 1)
                if len(parts) == 2:
                    l_txt, r_txt = parts
                    l_w = cr.text_extents(l_txt).width
                    r_w = cr.text_extents(r_txt).width
                    div_gap = 6.0
                    total_sw = l_w + r_w + div_gap * 2 + 1.0
                    if total_sw <= fw - 14.0:
                        sx = fx + (fw - total_sw) / 2.0
                        if is_active:
                            cr.set_source_rgba(0.43, 0.91, 0.72, 0.96)
                        else:
                            cr.set_source_rgba(0.72, 0.75, 0.82, 0.92)
                        cr.move_to(sx, fy + 29.5)
                        cr.show_text(l_txt)

                        div_x = sx + l_w + div_gap
                        cr.set_source_rgba(1.0, 1.0, 1.0, 0.16)
                        cr.set_line_width(0.8)
                        cr.move_to(div_x, fy + 21.5)
                        cr.line_to(div_x, fy + 30.0)
                        cr.stroke()

                        if is_active and not r_txt.startswith("0 "):
                            cr.set_source_rgba(0.77, 0.71, 0.99, 1.0)
                        else:
                            cr.set_source_rgba(0.72, 0.75, 0.82, 0.92)
                        cr.move_to(div_x + div_gap + 1.0, fy + 29.5)
                        cr.show_text(r_txt)
                    else:
                        s_txt = truncate_text_to_width(cr, sec_str, fw - 16.0)
                        s_ext = cr.text_extents(s_txt)
                        cr.set_source_rgba(0.43, 0.91, 0.72, 0.96) if is_active else cr.set_source_rgba(0.72, 0.75, 0.82, 0.92)
                        cr.move_to(fx + max(8.0, (fw - s_ext.width) / 2.0), fy + 29.5)
                        cr.show_text(s_txt)
                else:
                    s_txt = truncate_text_to_width(cr, sec_str, fw - 16.0)
                    s_ext = cr.text_extents(s_txt)
                    cr.set_source_rgba(0.43, 0.91, 0.72, 0.96) if is_active else cr.set_source_rgba(0.72, 0.75, 0.82, 0.92)
                    cr.move_to(fx + max(8.0, (fw - s_ext.width) / 2.0), fy + 29.5)
                    cr.show_text(s_txt)

        self.update_input_shape()
        return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--parent-pid", type=int, default=0)
    args = parser.parse_args()

    screen = Gdk.Screen.get_default()
    if screen is None or screen.get_rgba_visual() is None:
        sys.exit(2)

    items = {}
    buf = ""

    def handle_cmd(cmd):
        ctype = cmd.get("type")
        if ctype == "quit":
            Gtk.main_quit()
            return
        wid = cmd.get("windowId")
        if not wid:
            return
        if ctype == "remove-window":
            it = items.pop(wid, None)
            if it:
                it.win.destroy()
        elif ctype == "upsert-window":
            bounds = cmd.get("bounds") or {}
            visible = cmd.get("visible", True) is not False
            if wid not in items:
                items[wid] = OverlayWindowItem(wid, bounds, visible)
            else:
                it = items[wid]
                it.win.resize(int(bounds.get("width", 220)), int(bounds.get("height", 200)))
                it.win.move(int(bounds.get("x", 100)), int(bounds.get("y", 100)))
                if visible:
                    it.win.show_all()
                else:
                    it.win.hide()
        elif ctype == "set-scene" and wid in items:
            items[wid].scene = cmd.get("scene")
            items[wid].area.queue_draw()
        elif ctype == "update-state" and wid in items:
            items[wid].state = cmd.get("state") or {}
            items[wid].area.queue_draw()

    def on_stdin(source, condition):
        nonlocal buf
        if condition & GLib.IO_HUP:
            Gtk.main_quit()
            return False
        chunk = os.read(source.fileno(), 65536)
        if not chunk:
            Gtk.main_quit()
            return False
        buf += chunk.decode("utf-8", errors="replace")
        while "\n" in buf:
            line, buf = buf.split("\n", 1)
            line = line.strip()
            if not line:
                continue
            try:
                handle_cmd(json.loads(line))
            except Exception:
                pass
        return True

    def on_tick():
        if args.parent_pid > 0:
            try:
                os.kill(args.parent_pid, 0)
            except ProcessLookupError:
                Gtk.main_quit()
                return False
            except Exception:
                pass
        for it in items.values():
            it.area.queue_draw()
        return True

    GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, on_stdin)
    GLib.timeout_add(33, on_tick)

    mon = Gdk.Display.get_default().get_primary_monitor()
    wa = mon.get_workarea() if mon else None
    emit_event({
        "type": "ready",
        "platform": "linux",
        "pid": os.getpid(),
        "workArea": {
            "x": wa.x if wa else 0,
            "y": wa.y if wa else 0,
            "width": wa.width if wa else 1280,
            "height": wa.height if wa else 800,
        },
    })
    Gtk.main()


if __name__ == "__main__":
    main()
