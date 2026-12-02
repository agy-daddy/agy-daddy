import Cocoa
import CoreGraphics
import Darwin
import Foundation

// MARK: - Wire Models

struct OverlayBounds: Decodable {
  let x: Double?
  let y: Double?
  let width: Double?
  let height: Double?
}

struct OverlayViewBox: Decodable {
  let width: Double
  let height: Double
}

struct OverlayHitBox: Decodable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

struct OverlayMotionSpec: Decodable {
  let bobAmpY: Double?
  let bobFreqHz: Double?
  let swayAmpX: Double?
  let swayFreqHz: Double?
  let rotAmpDeg: Double?
  let rotFreqHz: Double?
  let phaseRad: Double?
  let blinkIntervalMs: Double?
  let states: [String]?
}

struct OverlaySpriteFrameRect: Decodable {
  let x: Double
  let y: Double
  let w: Double
  let h: Double
}

struct OverlaySceneLayer: Decodable {
  let id: String
  let kind: String
  let d: String?
  let cx: Double?
  let cy: Double?
  let r: Double?
  let rx: Double?
  let ry: Double?
  let x: Double?
  let y: Double?
  let width: Double?
  let height: Double?
  let cornerRadius: Double?
  let spritePath: String?
  let frameRects: [OverlaySpriteFrameRect]?
  let fill: String?
  let stroke: String?
  let strokeWidth: Double?
  let opacity: Double?
  let pivotX: Double?
  let pivotY: Double?
  let motion: OverlayMotionSpec?
}

struct OverlayParticlesSpec: Decodable {
  let preset: String?
  let color: String?
}

struct OverlayFpsSpec: Decodable {
  let active: Double?
  let idle: Double?
  let sleep: Double?
}

struct OverlaySceneSpec: Decodable {
  let sceneId: String
  let viewBox: OverlayViewBox
  let fps: OverlayFpsSpec?
  let hitBox: OverlayHitBox
  let layers: [OverlaySceneLayer]
  let particles: OverlayParticlesSpec?
}

struct OverlayRoamSpec: Decodable {
  let enabled: Bool?
  let mode: String?
  let baseSpeedPxPerSec: Double?
}

struct OverlayStatusPill: Decodable {
  let text: String
  let tone: String?
}

struct OverlayFooterSpec: Decodable {
  let primary: String
  let secondary: String?
  let tone: String?
}

struct OverlayBubbleSpec: Decodable {
  let id: String
  let kind: String
  let title: String
  let subtitle: String?
  let badge: String?
  let accentHex: String?
  let dismissible: Bool?
  let important: Bool?
  let index: Int?
  let total: Int?
}

struct OverlayContextMenuItem: Decodable {
  let id: String
  let type: String?
  let label: String?
  let checked: Bool?
  let enabled: Bool?
}

struct OverlayRuntimeState: Decodable {
  let animState: String?
  let speedFactor: Double?
  let tps: Double?
  let roam: OverlayRoamSpec?
  let scale: Double?
  let flipX: Bool?
  let statusPill: OverlayStatusPill?
  let footer: OverlayFooterSpec?
  let bubble: OverlayBubbleSpec?
  let contextMenu: [OverlayContextMenuItem]?
}

struct OverlayCommand: Decodable {
  let type: String
  let windowId: String?
  let bounds: OverlayBounds?
  let visible: Bool?
  let scene: OverlaySceneSpec?
  let state: OverlayRuntimeState?
}

// MARK: - Helpers

func connectUnixSocket(_ socketPath: String) -> Int32? {
  let pathBytes = Array(socketPath.utf8)
  var addr = sockaddr_un()
  addr.sun_family = sa_family_t(AF_UNIX)
  let maxLen = MemoryLayout.size(ofValue: addr.sun_path)
  guard pathBytes.count < maxLen else { return nil }
  let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
  guard fd >= 0 else { return nil }
  addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
  withUnsafeMutableBytes(of: &addr.sun_path) { rawBuf in
    rawBuf.initializeMemory(as: UInt8.self, repeating: 0)
    for (idx, byte) in pathBytes.enumerated() {
      rawBuf[idx] = byte
    }
  }
  let res = withUnsafePointer(to: &addr) { ptr in
    ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
      Darwin.connect(fd, saPtr, socklen_t(MemoryLayout<sockaddr_un>.size))
    }
  }
  if res != 0 {
    Darwin.close(fd)
    return nil
  }
  return fd
}

func nsColorFromHex(_ hexStr: String?, fallback: NSColor = .clear) -> NSColor {
  guard let raw = hexStr?.trimmingCharacters(in: .whitespacesAndNewlines),
        raw.hasPrefix("#") else {
    return fallback
  }
  let hex = String(raw.dropFirst())
  var val: UInt64 = 0
  guard Scanner(string: hex).scanHexInt64(&val) else { return fallback }
  if hex.count == 6 {
    let r = CGFloat((val >> 16) & 0xff) / 255.0
    let g = CGFloat((val >> 8) & 0xff) / 255.0
    let b = CGFloat(val & 0xff) / 255.0
    return NSColor(srgbRed: r, green: g, blue: b, alpha: 1.0)
  } else if hex.count == 8 {
    let r = CGFloat((val >> 24) & 0xff) / 255.0
    let g = CGFloat((val >> 16) & 0xff) / 255.0
    let b = CGFloat((val >> 8) & 0xff) / 255.0
    let a = CGFloat(val & 0xff) / 255.0
    return NSColor(srgbRed: r, green: g, blue: b, alpha: a)
  }
  return fallback
}

func parseSvgPath(_ d: String) -> CGPath {
  let path = CGMutablePath()
  var tokens: [String] = []
  var cur = ""
  let cmdSet = CharacterSet(charactersIn: "MLHVCSQTAZmlhvcsqtaz")
  for scalar in d.unicodeScalars {
    if cmdSet.contains(scalar) {
      if !cur.isEmpty { tokens.append(cur); cur = "" }
      tokens.append(String(scalar))
    } else if scalar == "," || CharacterSet.whitespacesAndNewlines.contains(scalar) {
      if !cur.isEmpty { tokens.append(cur); cur = "" }
    } else if scalar == "-" && !cur.isEmpty && !cur.hasSuffix("e") && !cur.hasSuffix("E") {
      tokens.append(cur)
      cur = "-"
    } else {
      cur.append(Character(scalar))
    }
  }
  if !cur.isEmpty { tokens.append(cur) }

  var i = 0
  var cx: CGFloat = 0
  var cy: CGFloat = 0
  var sx: CGFloat = 0
  var sy: CGFloat = 0
  var lastCmd = ""

  func nextNum() -> CGFloat {
    guard i < tokens.count else { return 0 }
    let v = Double(tokens[i]) ?? 0
    i += 1
    return CGFloat(v)
  }
  func hasNum() -> Bool {
    guard i < tokens.count else { return false }
    return Double(tokens[i]) != nil
  }

  while i < tokens.count {
    let tok = tokens[i]
    if tok.count == 1, let first = tok.unicodeScalars.first, cmdSet.contains(first) {
      lastCmd = tok
      i += 1
    } else if lastCmd.isEmpty {
      i += 1
      continue
    }

    switch lastCmd {
    case "M", "m":
      let rel = (lastCmd == "m")
      var first = true
      while hasNum() {
        let x = nextNum() + (rel ? cx : 0)
        let y = nextNum() + (rel ? cy : 0)
        if first {
          path.move(to: CGPoint(x: x, y: y))
          sx = x; sy = y
          first = false
        } else {
          path.addLine(to: CGPoint(x: x, y: y))
        }
        cx = x; cy = y
      }
      lastCmd = rel ? "l" : "L"
    case "L", "l":
      let rel = (lastCmd == "l")
      while hasNum() {
        let x = nextNum() + (rel ? cx : 0)
        let y = nextNum() + (rel ? cy : 0)
        path.addLine(to: CGPoint(x: x, y: y))
        cx = x; cy = y
      }
    case "H", "h":
      let rel = (lastCmd == "h")
      while hasNum() {
        let x = nextNum() + (rel ? cx : 0)
        path.addLine(to: CGPoint(x: x, y: cy))
        cx = x
      }
    case "V", "v":
      let rel = (lastCmd == "v")
      while hasNum() {
        let y = nextNum() + (rel ? cy : 0)
        path.addLine(to: CGPoint(x: cx, y: y))
        cy = y
      }
    case "C", "c":
      let rel = (lastCmd == "c")
      while hasNum() {
        let x1 = nextNum() + (rel ? cx : 0)
        let y1 = nextNum() + (rel ? cy : 0)
        let x2 = nextNum() + (rel ? cx : 0)
        let y2 = nextNum() + (rel ? cy : 0)
        let x = nextNum() + (rel ? cx : 0)
        let y = nextNum() + (rel ? cy : 0)
        path.addCurve(to: CGPoint(x: x, y: y), control1: CGPoint(x: x1, y: y1), control2: CGPoint(x: x2, y: y2))
        cx = x; cy = y
      }
    case "Q", "q":
      let rel = (lastCmd == "q")
      while hasNum() {
        let x1 = nextNum() + (rel ? cx : 0)
        let y1 = nextNum() + (rel ? cy : 0)
        let x = nextNum() + (rel ? cx : 0)
        let y = nextNum() + (rel ? cy : 0)
        path.addQuadCurve(to: CGPoint(x: x, y: y), control: CGPoint(x: x1, y: y1))
        cx = x; cy = y
      }
    case "Z", "z":
      path.closeSubpath()
      cx = sx; cy = sy
      lastCmd = ""
    default:
      if hasNum() { _ = nextNum() } else { lastCmd = "" }
    }
  }
  return path
}

// MARK: - Window & Canvas

final class OverlayPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

final class OverlayCanvasView: NSView {
  var windowId: String
  var scene: OverlaySceneSpec? { didSet { rebuildCaches() } }
  var state: OverlayRuntimeState?
  var emitInteraction: ((String, [String: Any]) -> Void)?
  var onRoamTick: (() -> Void)?

  private var cachedPaths: [String: CGPath] = [:]
  private var cachedImages: [String: NSImage] = [:]
  private var dragOriginScreen: NSPoint = .zero
  private var panelOriginStart: NSPoint = .zero
  private var didDrag: Bool = false
  private var dragStartedInPet: Bool = false
  private var isHovered: Bool = false
  private var trackingArea: NSTrackingArea?

  var currentPetHitRect: NSRect = .zero
  var currentBubbleRect: NSRect = .zero
  var currentDismissRect: NSRect = .zero
  var currentPrevRect: NSRect = .zero
  var currentNextRect: NSRect = .zero

  init(windowId: String, frame: NSRect) {
    self.windowId = windowId
    super.init(frame: frame)
    wantsLayer = true
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override var isFlipped: Bool { true }

  override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
    return true
  }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let ta = trackingArea { removeTrackingArea(ta) }
    let ta = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways], owner: self, userInfo: nil)
    addTrackingArea(ta)
    trackingArea = ta
  }

  override func mouseEntered(with event: NSEvent) {
    isHovered = true
  }

  override func mouseMoved(with event: NSEvent) {
    let pt = convert(event.locationInWindow, from: nil)
    let overInteractive = currentPetHitRect.contains(pt) || (!currentBubbleRect.isEmpty && currentBubbleRect.contains(pt))
    if overInteractive {
      NSCursor.pointingHand.set()
    } else {
      NSCursor.arrow.set()
    }
  }

  override func mouseExited(with event: NSEvent) {
    isHovered = false
    NSCursor.arrow.set()
  }

  func shouldPauseRoam() -> Bool {
    if isHovered || dragStartedInPet { return true }
    if state?.bubble != nil || state?.animState == "approval" { return true }
    return false
  }

  private func rebuildCaches() {
    cachedPaths.removeAll()
    cachedImages.removeAll()
    guard let scene = scene else { return }
    for layer in scene.layers {
      if layer.kind == "path", let d = layer.d {
        cachedPaths[layer.id] = parseSvgPath(d)
      } else if layer.kind == "sprite", let sp = layer.spritePath {
        if let img = NSImage(contentsOfFile: sp) {
          cachedImages[layer.id] = img
        }
      }
    }
    needsDisplay = true
  }

  override func hitTest(_ point: NSPoint) -> NSView? {
    let pt = convert(point, from: superview)
    if currentPetHitRect.contains(pt) || (!currentBubbleRect.isEmpty && currentBubbleRect.contains(pt)) {
      return self
    }
    return nil
  }

  override func mouseDown(with event: NSEvent) {
    let pt = convert(event.locationInWindow, from: nil)
    didDrag = false
    dragStartedInPet = false
    if let bid = state?.bubble?.id {
      if !currentDismissRect.isEmpty && currentDismissRect.contains(pt) {
        emitInteraction?("bubble-dismiss", ["bubbleId": bid])
        return
      }
      if !currentPrevRect.isEmpty && currentPrevRect.contains(pt) {
        emitInteraction?("bubble-prev", ["bubbleId": bid])
        return
      }
      if !currentNextRect.isEmpty && currentNextRect.contains(pt) {
        emitInteraction?("bubble-next", ["bubbleId": bid])
        return
      }
      if !currentBubbleRect.isEmpty && currentBubbleRect.contains(pt) {
        emitInteraction?("bubble-click", ["bubbleId": bid])
        return
      }
    }
    if currentPetHitRect.contains(pt) {
      dragStartedInPet = true
      dragOriginScreen = NSEvent.mouseLocation
      panelOriginStart = window?.frame.origin ?? .zero
    }
  }

  override func mouseDragged(with event: NSEvent) {
    guard dragStartedInPet, let win = window else { return }
    let cur = NSEvent.mouseLocation
    let dx = cur.x - dragOriginScreen.x
    let dy = cur.y - dragOriginScreen.y
    if abs(dx) > 3 || abs(dy) > 3 {
      didDrag = true
    }
    if didDrag {
      win.setFrameOrigin(NSPoint(x: panelOriginStart.x + dx, y: panelOriginStart.y + dy))
    }
  }

  override func mouseUp(with event: NSEvent) {
    if dragStartedInPet {
      if didDrag, let win = window {
        let f = win.frame
        emitInteraction?("position-changed", [
          "bounds": [
            "x": Int(round(f.origin.x)),
            "y": Int(round(f.origin.y)),
            "width": Int(round(f.size.width)),
            "height": Int(round(f.size.height))
          ]
        ])
      } else if event.clickCount >= 2 {
        emitInteraction?("pet-double-click", [:])
      } else {
        emitInteraction?("pet-click", [:])
      }
    }
    dragStartedInPet = false
    didDrag = false
  }

  override func rightMouseDown(with event: NSEvent) {
    guard let items = state?.contextMenu, !items.isEmpty else { return }
    let menu = NSMenu()
    for item in items {
      if item.type == "separator" {
        menu.addItem(NSMenuItem.separator())
        continue
      }
      let mi = NSMenuItem(title: item.label ?? item.id, action: #selector(handleMenuClick(_:)), keyEquivalent: "")
      mi.target = self
      mi.representedObject = item.id
      mi.isEnabled = (item.enabled != false)
      if item.type == "checkbox" && item.checked == true {
        mi.state = .on
      }
      menu.addItem(mi)
    }
    NSMenu.popUpContextMenu(menu, with: event, for: self)
  }

  @objc private func handleMenuClick(_ sender: NSMenuItem) {
    if let itemId = sender.representedObject as? String {
      emitInteraction?("menu-click", ["itemId": itemId])
    }
  }

  override func draw(_ dirtyRect: NSRect) {
    guard let ctx = NSGraphicsContext.current?.cgContext else { return }
    ctx.clear(bounds)

    let nowSec = Date().timeIntervalSinceReferenceDate
    let animState = state?.animState ?? "idle"
    let speedFactor = max(0.25, min(4.0, state?.speedFactor ?? 1.0))
    let petScale = max(0.6, min(2.0, state?.scale ?? 1.0))

    let bubbleTotal = max(1, state?.bubble?.total ?? 1)
    let hasPager = (state?.bubble != nil) && bubbleTotal > 1
    let bubbleCardH: CGFloat = hasPager ? 88 : 70
    let bubbleHeight: CGFloat = (state?.bubble != nil) ? (bubbleCardH + 6) : 0
    let footerSpec = state?.footer
    let hasFooter = (footerSpec != nil) && !(footerSpec?.primary.isEmpty ?? true)
    let footerHasSecondary = hasFooter && !((footerSpec?.secondary ?? "").isEmpty)
    let footerCardH: CGFloat = footerHasSecondary ? 38 : 22
    let footerHeight: CGFloat = hasFooter ? (footerCardH + 10) : 0
    let petArea = NSRect(x: 0, y: bubbleHeight, width: bounds.width, height: max(48, bounds.height - bubbleHeight - footerHeight))

    if let scene = scene {
      let vbW = max(1.0, scene.viewBox.width)
      let vbH = max(1.0, scene.viewBox.height)
      let fitScale = min(petArea.width / CGFloat(vbW), petArea.height / CGFloat(vbH)) * CGFloat(petScale)
      let drawW = CGFloat(vbW) * fitScale
      let drawH = CGFloat(vbH) * fitScale
      let ox = petArea.origin.x + (petArea.width - drawW) / 2.0
      let oy = petArea.origin.y + (petArea.height - drawH) / 2.0

      currentPetHitRect = NSRect(
        x: ox + CGFloat(scene.hitBox.x) * fitScale,
        y: oy + CGFloat(scene.hitBox.y) * fitScale,
        width: CGFloat(scene.hitBox.width) * fitScale,
        height: CGFloat(scene.hitBox.height) * fitScale
      )

      ctx.saveGState()
      ctx.translateBy(x: ox, y: oy)
      ctx.scaleBy(x: fitScale, y: fitScale)
      if state?.flipX == true {
        ctx.translateBy(x: CGFloat(vbW), y: 0)
        ctx.scaleBy(x: -1, y: 1)
      }

      for layer in scene.layers {
        if let allowed = layer.motion?.states, !allowed.contains(animState) { continue }
        ctx.saveGState()
        var tx: CGFloat = 0
        var ty: CGFloat = 0
        var rot: CGFloat = 0
        var sy: CGFloat = 1
        if let m = layer.motion {
          let phase = m.phaseRad ?? 0
          if let ampY = m.bobAmpY, let fY = m.bobFreqHz, fY > 0 {
            ty += CGFloat(ampY * sin(2.0 * Double.pi * fY * speedFactor * nowSec + phase))
          }
          if let ampX = m.swayAmpX, let fX = m.swayFreqHz, fX > 0 {
            tx += CGFloat(ampX * sin(2.0 * Double.pi * fX * speedFactor * nowSec + phase))
          }
          if let ampR = m.rotAmpDeg, let fR = m.rotFreqHz, fR > 0 {
            rot = CGFloat((ampR * Double.pi / 180.0) * sin(2.0 * Double.pi * fR * speedFactor * nowSec + phase))
          }
          if let blink = m.blinkIntervalMs, blink > 0 {
            let modMs = (nowSec * 1000.0).truncatingRemainder(dividingBy: blink)
            if modMs < 130.0 { sy = 0.12 }
          }
        }
        let px = CGFloat(layer.pivotX ?? vbW / 2.0)
        let py = CGFloat(layer.pivotY ?? vbH / 2.0)
        ctx.translateBy(x: px + tx, y: py + ty)
        if rot != 0 { ctx.rotate(by: rot) }
        if sy != 1 { ctx.scaleBy(x: 1, y: sy) }
        ctx.translateBy(x: -px, y: -py)
        if let alpha = layer.opacity { ctx.setAlpha(CGFloat(alpha)) }

        let fillColor = nsColorFromHex(layer.fill, fallback: .clear)
        let strokeColor = nsColorFromHex(layer.stroke, fallback: .clear)
        let hasFill = (layer.fill != nil && layer.fill != "none")
        let hasStroke = (layer.stroke != nil && layer.stroke != "none")

        if layer.kind == "path", let cgPath = cachedPaths[layer.id] {
          ctx.addPath(cgPath)
          if hasFill && hasStroke {
            ctx.setFillColor(fillColor.cgColor)
            ctx.setStrokeColor(strokeColor.cgColor)
            ctx.setLineWidth(CGFloat(layer.strokeWidth ?? 1.5))
            ctx.drawPath(using: .fillStroke)
          } else if hasFill {
            ctx.setFillColor(fillColor.cgColor)
            ctx.fillPath()
          } else if hasStroke {
            ctx.setStrokeColor(strokeColor.cgColor)
            ctx.setLineWidth(CGFloat(layer.strokeWidth ?? 1.5))
            ctx.strokePath()
          }
        } else if layer.kind == "circle" {
          let r = CGFloat(layer.r ?? 10)
          let rect = CGRect(x: CGFloat(layer.cx ?? 0) - r, y: CGFloat(layer.cy ?? 0) - r, width: r * 2, height: r * 2)
          if hasFill { ctx.setFillColor(fillColor.cgColor); ctx.fillEllipse(in: rect) }
          if hasStroke {
            ctx.setStrokeColor(strokeColor.cgColor)
            ctx.setLineWidth(CGFloat(layer.strokeWidth ?? 1.5))
            ctx.strokeEllipse(in: rect)
          }
        } else if layer.kind == "ellipse" {
          let rx = CGFloat(layer.rx ?? 10)
          let ry = CGFloat(layer.ry ?? 10)
          let rect = CGRect(x: CGFloat(layer.cx ?? 0) - rx, y: CGFloat(layer.cy ?? 0) - ry, width: rx * 2, height: ry * 2)
          if hasFill { ctx.setFillColor(fillColor.cgColor); ctx.fillEllipse(in: rect) }
          if hasStroke {
            ctx.setStrokeColor(strokeColor.cgColor)
            ctx.setLineWidth(CGFloat(layer.strokeWidth ?? 1.5))
            ctx.strokeEllipse(in: rect)
          }
        } else if layer.kind == "rect" {
          let rect = CGRect(x: CGFloat(layer.x ?? 0), y: CGFloat(layer.y ?? 0), width: CGFloat(layer.width ?? 10), height: CGFloat(layer.height ?? 10))
          let cr = CGFloat(layer.cornerRadius ?? 0)
          let p = CGPath(roundedRect: rect, cornerWidth: cr, cornerHeight: cr, transform: nil)
          ctx.addPath(p)
          if hasFill && hasStroke {
            ctx.setFillColor(fillColor.cgColor)
            ctx.setStrokeColor(strokeColor.cgColor)
            ctx.setLineWidth(CGFloat(layer.strokeWidth ?? 1.5))
            ctx.drawPath(using: .fillStroke)
          } else if hasFill {
            ctx.setFillColor(fillColor.cgColor)
            ctx.fillPath()
          } else if hasStroke {
            ctx.setStrokeColor(strokeColor.cgColor)
            ctx.setLineWidth(CGFloat(layer.strokeWidth ?? 1.5))
            ctx.strokePath()
          }
        } else if layer.kind == "sprite", let img = cachedImages[layer.id] {
          let dest = NSRect(x: layer.x ?? 0, y: layer.y ?? 0, width: layer.width ?? vbW, height: layer.height ?? vbH)
          img.draw(in: dest)
        }
        ctx.restoreGState()
      }
      ctx.restoreGState()
    } else {
      currentPetHitRect = NSRect(x: bounds.width / 4, y: bounds.height / 4, width: bounds.width / 2, height: bounds.height / 2)
    }

    // Draw Bubble if present
    if let bubble = state?.bubble {
      let total = max(1, bubble.total ?? 1)
      let idx = min(max(0, bubble.index ?? 0), total - 1)
      let showPager = total > 1
      let isImportant = (bubble.important == true) || (bubble.kind == "approval")
      let cardH: CGFloat = showPager ? 88 : 70
      let bRect = NSRect(x: 6, y: 4, width: max(120, bounds.width - 12), height: cardH)
      currentBubbleRect = bRect

      let bgPath = NSBezierPath(roundedRect: bRect, xRadius: 10, yRadius: 10)
      ctx.saveGState()
      bgPath.addClip()
      NSColor(srgbRed: 0.08, green: 0.09, blue: 0.13, alpha: 0.94).setFill()
      bgPath.fill()
      if isImportant {
        NSColor(srgbRed: 0.94, green: 0.27, blue: 0.27, alpha: 1.0).setFill()
        NSRect(x: bRect.minX, y: bRect.minY, width: 3, height: bRect.height).fill()
      }
      ctx.restoreGState()

      let accent = nsColorFromHex(bubble.accentHex, fallback: NSColor(srgbRed: 0.65, green: 0.55, blue: 0.98, alpha: 1.0))
      let borderColor: NSColor
      if isImportant {
        borderColor = NSColor(srgbRed: 0.92, green: 0.70, blue: 0.03, alpha: 0.9)
      } else if bubble.kind == "error" {
        borderColor = NSColor(srgbRed: 0.94, green: 0.27, blue: 0.27, alpha: 0.9)
      } else {
        borderColor = accent.withAlphaComponent(0.75)
      }
      borderColor.setStroke()
      bgPath.lineWidth = 1.25
      bgPath.stroke()

      // Header tags & ignore button
      var tagX = bRect.minX + 10
      let headerY = bRect.minY + 6
      let maxTagX = (bubble.dismissible != false) ? (bRect.maxX - 48) : (bRect.maxX - 10)

      if isImportant {
        let impRect = NSRect(x: tagX, y: headerY, width: 30, height: 15)
        let impPath = NSBezierPath(roundedRect: impRect, xRadius: 7.5, yRadius: 7.5)
        NSColor(srgbRed: 0.94, green: 0.27, blue: 0.27, alpha: 1.0).setFill()
        impPath.fill()
        let impStyle = NSMutableParagraphStyle()
        impStyle.alignment = .center
        let impAttrs: [NSAttributedString.Key: Any] = [
          .font: NSFont.systemFont(ofSize: 9, weight: .bold),
          .foregroundColor: NSColor.white,
          .paragraphStyle: impStyle
        ]
        ("重要" as NSString).draw(in: NSRect(x: impRect.minX, y: impRect.minY + 1.5, width: impRect.width, height: 12), withAttributes: impAttrs)
        tagX += 34
      }

      if let badge = bubble.badge, !badge.isEmpty, tagX + 26 < maxTagX {
        let badgeFont = NSFont.systemFont(ofSize: 9, weight: .semibold)
        let measuredW = ceil((badge as NSString).size(withAttributes: [.font: badgeFont]).width) + 10
        let badgeW = min(maxTagX - tagX, max(28, measuredW))
        let badgeRect = NSRect(x: tagX, y: headerY, width: badgeW, height: 15)
        let badgePath = NSBezierPath(roundedRect: badgeRect, xRadius: 7.5, yRadius: 7.5)
        let badgeBg: NSColor
        let badgeFg: NSColor
        if bubble.kind == "approval" {
          badgeBg = NSColor(srgbRed: 0.92, green: 0.70, blue: 0.03, alpha: 0.20)
          badgeFg = NSColor(srgbRed: 0.98, green: 0.80, blue: 0.08, alpha: 1.0)
        } else if bubble.kind == "error" {
          badgeBg = NSColor(srgbRed: 0.94, green: 0.27, blue: 0.27, alpha: 0.20)
          badgeFg = NSColor(srgbRed: 0.97, green: 0.44, blue: 0.44, alpha: 1.0)
        } else {
          badgeBg = accent.withAlphaComponent(0.20)
          badgeFg = accent
        }
        badgeBg.setFill()
        badgePath.fill()
        let bStyle = NSMutableParagraphStyle()
        bStyle.alignment = .center
        bStyle.lineBreakMode = .byTruncatingTail
        (badge as NSString).draw(
          in: NSRect(x: badgeRect.minX + 3, y: badgeRect.minY + 1.5, width: badgeRect.width - 6, height: 12),
          withAttributes: [.font: badgeFont, .foregroundColor: badgeFg, .paragraphStyle: bStyle]
        )
      }

      if bubble.dismissible != false {
        let dRect = NSRect(x: bRect.maxX - 42, y: bRect.minY + 5, width: 34, height: 16)
        currentDismissRect = dRect.insetBy(dx: -2, dy: -2)
        let dPath = NSBezierPath(roundedRect: dRect, xRadius: 4, yRadius: 4)
        NSColor(white: 1.0, alpha: 0.08).setFill()
        dPath.fill()
        NSColor(white: 1.0, alpha: 0.22).setStroke()
        dPath.lineWidth = 0.8
        dPath.stroke()
        let dStyle = NSMutableParagraphStyle()
        dStyle.alignment = .center
        ("忽略" as NSString).draw(
          in: NSRect(x: dRect.minX, y: dRect.minY + 2, width: dRect.width, height: 12),
          withAttributes: [
            .font: NSFont.systemFont(ofSize: 9, weight: .medium),
            .foregroundColor: NSColor(white: 0.84, alpha: 1.0),
            .paragraphStyle: dStyle
          ]
        )
      } else {
        currentDismissRect = .zero
      }

      // Single-line truncated title
      let titleStyle = NSMutableParagraphStyle()
      titleStyle.lineBreakMode = .byTruncatingTail
      let titleAttrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
        .foregroundColor: NSColor.white,
        .paragraphStyle: titleStyle
      ]
      (bubble.title as NSString).draw(
        in: NSRect(x: bRect.minX + 10, y: bRect.minY + 24, width: bRect.width - 20, height: 14),
        withAttributes: titleAttrs
      )

      // 2-line clamped subtitle with ellipsis
      if let sub = bubble.subtitle, !sub.isEmpty {
        let subStyle = NSMutableParagraphStyle()
        subStyle.lineBreakMode = .byWordWrapping
        subStyle.minimumLineHeight = 13
        subStyle.maximumLineHeight = 13
        let subAttrs: [NSAttributedString.Key: Any] = [
          .font: NSFont.systemFont(ofSize: 10, weight: .regular),
          .foregroundColor: NSColor(white: 0.82, alpha: 1.0),
          .paragraphStyle: subStyle
        ]
        let subRect = NSRect(x: bRect.minX + 10, y: bRect.minY + 39, width: bRect.width - 20, height: 27)
        (sub as NSString).draw(with: subRect, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: subAttrs)
      }

      // Footer pager
      if showPager {
        let divY = bRect.maxY - 21
        NSColor(white: 1.0, alpha: 0.12).setStroke()
        let divPath = NSBezierPath()
        divPath.move(to: NSPoint(x: bRect.minX + 8, y: divY))
        divPath.line(to: NSPoint(x: bRect.maxX - 8, y: divY))
        divPath.lineWidth = 0.8
        divPath.stroke()

        let pagerY = bRect.maxY - 19
        let prevRect = NSRect(x: bRect.maxX - 82, y: pagerY, width: 18, height: 15)
        let countRect = NSRect(x: bRect.maxX - 62, y: pagerY + 1, width: 34, height: 14)
        let nextRect = NSRect(x: bRect.maxX - 26, y: pagerY, width: 18, height: 15)
        currentPrevRect = prevRect.insetBy(dx: -2, dy: -2)
        currentNextRect = nextRect.insetBy(dx: -2, dy: -2)

        let btnStyle = NSMutableParagraphStyle()
        btnStyle.alignment = .center
        let btnAttrs: [NSAttributedString.Key: Any] = [
          .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
          .foregroundColor: NSColor(white: 0.88, alpha: 1.0),
          .paragraphStyle: btnStyle
        ]
        for (rect, label) in [(prevRect, "‹"), (nextRect, "›")] {
          let p = NSBezierPath(roundedRect: rect, xRadius: 3.5, yRadius: 3.5)
          NSColor(white: 1.0, alpha: 0.08).setFill()
          p.fill()
          NSColor(white: 1.0, alpha: 0.18).setStroke()
          p.lineWidth = 0.7
          p.stroke()
          (label as NSString).draw(in: NSRect(x: rect.minX, y: rect.minY + 0.5, width: rect.width, height: 13), withAttributes: btnAttrs)
        }

        let countAttrs: [NSAttributedString.Key: Any] = [
          .font: NSFont.monospacedDigitSystemFont(ofSize: 9.5, weight: .medium),
          .foregroundColor: NSColor(white: 0.72, alpha: 1.0),
          .paragraphStyle: btnStyle
        ]
        ("\(idx + 1)/\(total)" as NSString).draw(in: countRect, withAttributes: countAttrs)
      } else {
        currentPrevRect = .zero
        currentNextRect = .zero
      }
    } else {
      currentBubbleRect = .zero
      currentDismissRect = .zero
      currentPrevRect = .zero
      currentNextRect = .zero
    }

    if hasFooter, let footer = footerSpec {
      let isActive = footer.tone == "active"
      let pFont = NSFont.systemFont(ofSize: 10.5, weight: .semibold)
      let sFont = NSFont.monospacedDigitSystemFont(ofSize: 9.5, weight: .medium)
      let pMeasuredW = ceil((footer.primary as NSString).size(withAttributes: [.font: pFont]).width)
      let secStr = footer.secondary ?? ""
      let sMeasuredW = secStr.isEmpty ? 0.0 : ceil((secStr as NSString).size(withAttributes: [.font: sFont]).width)

      let dotSize: CGFloat = 5.5
      let dotGap: CGFloat = 5.0
      let maxFooterW = max(132.0, bounds.width - 16.0)
      let minFooterW = min(maxFooterW, 132.0)
      let contentTargetW = max(pMeasuredW + dotSize + dotGap + 22.0, sMeasuredW + 28.0)
      let fW = min(maxFooterW, max(minFooterW, contentTargetW))
      let fX = (bounds.width - fW) / 2.0
      let fY = max(0.0, bounds.height - footerCardH - 6.0)
      let fRect = NSRect(x: fX, y: fY, width: fW, height: footerCardH)
      let fPath = NSBezierPath(roundedRect: fRect, xRadius: 11, yRadius: 11)

      // Soft drop shadow
      ctx.saveGState()
      let shadow = NSShadow()
      shadow.shadowColor = NSColor(srgbRed: 0.02, green: 0.03, blue: 0.08, alpha: 0.45)
      shadow.shadowOffset = NSSize(width: 0, height: -2)
      shadow.shadowBlurRadius = 6
      shadow.set()
      NSColor(srgbRed: 0.09, green: 0.10, blue: 0.15, alpha: 0.90).setFill()
      fPath.fill()
      ctx.restoreGState()

      // Subtle vertical dark glass gradient + top edge highlight
      ctx.saveGState()
      fPath.addClip()
      if let cs = CGColorSpace(name: CGColorSpace.sRGB),
         let cgGrad = CGGradient(
           colorsSpace: cs,
           colors: [
             NSColor(srgbRed: 0.14, green: 0.15, blue: 0.22, alpha: 0.92).cgColor,
             NSColor(srgbRed: 0.08, green: 0.09, blue: 0.14, alpha: 0.94).cgColor
           ] as CFArray,
           locations: [0.0, 1.0]
         ) {
        ctx.drawLinearGradient(
          cgGrad,
          start: CGPoint(x: fRect.midX, y: fRect.minY),
          end: CGPoint(x: fRect.midX, y: fRect.maxY),
          options: []
        )
      }
      NSColor(white: 1.0, alpha: 0.12).setStroke()
      let hlPath = NSBezierPath()
      hlPath.move(to: NSPoint(x: fRect.minX + 10, y: fRect.minY + 0.75))
      hlPath.line(to: NSPoint(x: fRect.maxX - 10, y: fRect.minY + 0.75))
      hlPath.lineWidth = 0.75
      hlPath.stroke()
      ctx.restoreGState()

      let borderColor = isActive
        ? NSColor(srgbRed: 0.65, green: 0.55, blue: 0.98, alpha: 0.38)
        : NSColor(white: 1.0, alpha: 0.14)
      borderColor.setStroke()
      fPath.lineWidth = 0.85
      fPath.stroke()

      // Row 1: status indicator dot + model name
      let row1Y = fRect.minY + (footerHasSecondary ? 5.0 : 4.5)
      let maxTextW = max(36.0, fRect.width - 20.0 - dotSize - dotGap)
      let drawnTextW = min(maxTextW, pMeasuredW)
      let row1W = dotSize + dotGap + drawnTextW
      let row1X = fRect.minX + (fRect.width - row1W) / 2.0
      let dotY = row1Y + (13.0 - dotSize) / 2.0
      let dotRect = NSRect(x: row1X, y: dotY, width: dotSize, height: dotSize)

      if isActive {
        let pulse = 0.22 + 0.16 * sin(nowSec * 3.5)
        let haloRect = dotRect.insetBy(dx: -2.2, dy: -2.2)
        NSColor(srgbRed: 0.20, green: 0.83, blue: 0.60, alpha: pulse).setFill()
        NSBezierPath(ovalIn: haloRect).fill()
        NSColor(srgbRed: 0.20, green: 0.83, blue: 0.60, alpha: 1.0).setFill()
      } else {
        NSColor(srgbRed: 0.58, green: 0.64, blue: 0.72, alpha: 0.75).setFill()
      }
      NSBezierPath(ovalIn: dotRect).fill()

      let pStyle = NSMutableParagraphStyle()
      pStyle.alignment = .left
      pStyle.lineBreakMode = .byTruncatingTail
      let pAttrs: [NSAttributedString.Key: Any] = [
        .font: pFont,
        .foregroundColor: NSColor(srgbRed: 0.96, green: 0.97, blue: 0.99, alpha: 0.98),
        .paragraphStyle: pStyle
      ]
      (footer.primary as NSString).draw(
        in: NSRect(x: row1X + dotSize + dotGap, y: row1Y, width: maxTextW, height: 14),
        withAttributes: pAttrs
      )

      // Row 2: working sessions | tok/s
      if !secStr.isEmpty {
        let row2Y = fRect.minY + 21.0
        let parts = secStr.components(separatedBy: " · ")
        let secBaseColor = NSColor(srgbRed: 0.72, green: 0.75, blue: 0.82, alpha: 0.92)
        let leftColor = isActive
          ? NSColor(srgbRed: 0.43, green: 0.91, blue: 0.72, alpha: 0.96)
          : secBaseColor

        if parts.count == 2 {
          let leftStr = parts[0]
          let rightStr = parts[1]
          let leftW = ceil((leftStr as NSString).size(withAttributes: [.font: sFont]).width)
          let rightW = ceil((rightStr as NSString).size(withAttributes: [.font: sFont]).width)
          let divGap: CGFloat = 6.0
          let totalSecW = leftW + rightW + divGap * 2 + 1.0

          if totalSecW <= fRect.width - 14.0 {
            let sx = fRect.minX + (fRect.width - totalSecW) / 2.0
            let segStyle = NSMutableParagraphStyle()
            segStyle.alignment = .left
            segStyle.lineBreakMode = .byClipping

            (leftStr as NSString).draw(
              in: NSRect(x: sx, y: row2Y, width: leftW + 2.0, height: 13),
              withAttributes: [.font: sFont, .foregroundColor: leftColor, .paragraphStyle: segStyle]
            )

            let divX = sx + leftW + divGap
            NSColor(white: 1.0, alpha: 0.16).setStroke()
            let divLine = NSBezierPath()
            divLine.move(to: NSPoint(x: divX, y: row2Y + 2.0))
            divLine.line(to: NSPoint(x: divX, y: row2Y + 10.5))
            divLine.lineWidth = 0.8
            divLine.stroke()

            let hasNonZeroTps = isActive && !rightStr.hasPrefix("0 ")
            let rightColor = hasNonZeroTps
              ? NSColor(srgbRed: 0.77, green: 0.71, blue: 0.99, alpha: 1.0)
              : secBaseColor
            (rightStr as NSString).draw(
              in: NSRect(x: divX + divGap + 1.0, y: row2Y, width: rightW + 2.0, height: 13),
              withAttributes: [.font: sFont, .foregroundColor: rightColor, .paragraphStyle: segStyle]
            )
          } else {
            let cStyle = NSMutableParagraphStyle()
            cStyle.alignment = .center
            cStyle.lineBreakMode = .byTruncatingTail
            (secStr as NSString).draw(
              in: NSRect(x: fRect.minX + 8, y: row2Y, width: fRect.width - 16, height: 13),
              withAttributes: [.font: sFont, .foregroundColor: leftColor, .paragraphStyle: cStyle]
            )
          }
        } else {
          let cStyle = NSMutableParagraphStyle()
          cStyle.alignment = .center
          cStyle.lineBreakMode = .byTruncatingTail
          (secStr as NSString).draw(
            in: NSRect(x: fRect.minX + 8, y: row2Y, width: fRect.width - 16, height: 13),
            withAttributes: [.font: sFont, .foregroundColor: leftColor, .paragraphStyle: cStyle]
          )
        }
      }
    }
  }
}

// MARK: - App Delegate

final class OverlayAppDelegate: NSObject, NSApplicationDelegate {
  private var socketPath: String?
  private var parentPid: Int32
  private var socketFd: Int32 = -1
  private let outputLock = NSLock()
  private var windows: [String: (panel: OverlayPanel, view: OverlayCanvasView, roamDir: CGFloat)] = [:]
  private var animTimer: Timer?
  private var parentWatchTimer: Timer?

  init(socketPath: String?, parentPid: Int32) {
    self.socketPath = socketPath
    self.parentPid = parentPid
    super.init()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.accessory)
    if let sock = socketPath, !sock.isEmpty {
      guard let fd = connectUnixSocket(sock) else {
        NSApp.terminate(nil)
        return
      }
      socketFd = fd
    }

    startInputLoop()
    startTimers()

    let visibleFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 25, width: 1440, height: 875)
    emitEvent([
      "type": "ready",
      "platform": "darwin",
      "pid": Int(ProcessInfo.processInfo.processIdentifier),
      "workArea": [
        "x": Int(visibleFrame.origin.x),
        "y": Int(visibleFrame.origin.y),
        "width": Int(visibleFrame.size.width),
        "height": Int(visibleFrame.size.height)
      ]
    ])
  }

  private func emitEvent(_ payload: [String: Any]) {
    outputLock.lock()
    defer { outputLock.unlock() }
    guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
          var line = String(data: data, encoding: .utf8) else { return }
    line.append("\n")
    if socketFd >= 0 {
      let bytes = Array(line.utf8)
      bytes.withUnsafeBufferPointer { buf in
        guard let base = buf.baseAddress else { return }
        var sent = 0
        while sent < buf.count {
          let n = Darwin.write(socketFd, base.advanced(by: sent), buf.count - sent)
          if n <= 0 {
            if n < 0 && errno == EINTR { continue }
            break
          }
          sent += n
        }
      }
    } else {
      FileHandle.standardOutput.write(Data(line.utf8))
    }
  }

  private func startTimers() {
    animTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
      self?.tickFrames()
    }
    if parentPid > 0 {
      parentWatchTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
        guard let self = self else { return }
        if Darwin.kill(self.parentPid, 0) != 0 && errno == ESRCH {
          NSApp.terminate(nil)
        }
      }
    }
  }

  private func tickFrames() {
    let dt: CGFloat = 1.0 / 30.0
    let work = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 25, width: 1440, height: 875)
    for (wid, entry) in windows {
      let view = entry.view
      let panel = entry.panel
      guard panel.isVisible else { continue }
      if let roam = view.state?.roam, roam.enabled == true,
         let baseSpeed = roam.baseSpeedPxPerSec, baseSpeed > 0,
         !view.shouldPauseRoam(),
         view.state?.animState != "sleeping" {
        let speedFactor = CGFloat(max(0.25, min(4.0, view.state?.speedFactor ?? 1.0)))
        var dir = entry.roamDir
        var origin = panel.frame.origin
        origin.x += dir * CGFloat(baseSpeed) * speedFactor * dt
        if origin.x <= work.minX {
          origin.x = work.minX
          dir = 1
        } else if origin.x + panel.frame.width >= work.maxX {
          origin.x = max(work.minX, work.maxX - panel.frame.width)
          dir = -1
        }
        panel.setFrameOrigin(origin)
        windows[wid]?.roamDir = dir
      }
      view.needsDisplay = true
    }
  }

  private func startInputLoop() {
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self = self else { return }
      var buffer = Data()
      var temp = [UInt8](repeating: 0, count: 65536)
      while true {
        let n: Int
        if self.socketFd >= 0 {
          n = Darwin.read(self.socketFd, &temp, temp.count)
        } else {
          let d = FileHandle.standardInput.availableData
          n = d.count
          if n > 0 { d.copyBytes(to: &temp, count: min(n, temp.count)) }
        }
        if n <= 0 {
          DispatchQueue.main.async { NSApp.terminate(nil) }
          break
        }
        buffer.append(temp, count: n)
        while let range = buffer.firstRange(of: Data([0x0a])) {
          let lineData = buffer.subdata(in: 0..<range.lowerBound)
          buffer.removeSubrange(0...range.lowerBound)
          if let cmd = try? JSONDecoder().decode(OverlayCommand.self, from: lineData) {
            DispatchQueue.main.async { self.handleCommand(cmd) }
          }
        }
      }
    }
  }

  private func handleCommand(_ cmd: OverlayCommand) {
    if cmd.type == "quit" {
      NSApp.terminate(nil)
      return
    }
    guard let wid = cmd.windowId, !wid.isEmpty else { return }

    if cmd.type == "remove-window" {
      if let entry = windows.removeValue(forKey: wid) {
        entry.panel.orderOut(nil)
        entry.panel.close()
      }
      return
    }

    if cmd.type == "upsert-window" {
      let w = CGFloat(cmd.bounds?.width ?? 220)
      let h = CGFloat(cmd.bounds?.height ?? 200)
      let x = CGFloat(cmd.bounds?.x ?? 100)
      let y = CGFloat(cmd.bounds?.y ?? 100)
      let rect = NSRect(x: x, y: y, width: w, height: h)

      if let entry = windows[wid] {
        entry.panel.setFrame(rect, display: true)
        if cmd.visible == false {
          entry.panel.orderOut(nil)
        } else {
          entry.panel.orderFrontRegardless()
        }
      } else {
        let panel = OverlayPanel(
          contentRect: rect,
          styleMask: [.borderless, .nonactivatingPanel],
          backing: .buffered,
          defer: false
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.ignoresMouseEvents = false
        panel.isMovableByWindowBackground = false

        let view = OverlayCanvasView(windowId: wid, frame: NSRect(origin: .zero, size: rect.size))
        view.autoresizingMask = [.width, .height]
        view.emitInteraction = { [weak self] evType, extra in
          var payload: [String: Any] = ["type": "interaction", "windowId": wid, "eventType": evType]
          for (k, v) in extra { payload[k] = v }
          self?.emitEvent(payload)
        }
        panel.contentView = view
        windows[wid] = (panel: panel, view: view, roamDir: 1.0)
        if cmd.visible != false {
          panel.orderFrontRegardless()
        }
      }
      return
    }

    if cmd.type == "set-scene", let scene = cmd.scene, let entry = windows[wid] {
      entry.view.scene = scene
      return
    }

    if cmd.type == "update-state", let st = cmd.state, let entry = windows[wid] {
      entry.view.state = st
      entry.view.needsDisplay = true
    }
  }
}

// MARK: - Entrypoint

var sockArg: String? = nil
var ppidArg: Int32 = 0
var idx = 1
let args = CommandLine.arguments
while idx < args.count {
  if args[idx] == "--socket", idx + 1 < args.count {
    sockArg = args[idx + 1]
    idx += 2
  } else if args[idx] == "--parent-pid", idx + 1 < args.count {
    ppidArg = Int32(args[idx + 1]) ?? 0
    idx += 2
  } else {
    idx += 1
  }
}

let app = NSApplication.shared
let delegate = OverlayAppDelegate(socketPath: sockArg, parentPid: ppidArg)
app.delegate = delegate
app.run()
