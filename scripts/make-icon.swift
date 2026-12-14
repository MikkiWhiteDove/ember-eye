// Рисует иконку Ember Eye: ASCII-глаз с узором «Клинки» внутри скруглённого квадрата macOS.
// Запуск: swift scripts/make-icon.swift assets/icon-1024.png
import AppKit

let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon-1024.png"
let S: CGFloat = 1024
let body = NSRect(x: 100, y: 100, width: 824, height: 824)          // сетка иконок macOS
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(S), pixelsHigh: Int(S), bitsPerSample: 8,
                           samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                           bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor.clear.set(); NSRect(x: 0, y: 0, width: S, height: S).fill()

// тень под иконкой
let shadow = NSShadow(); shadow.shadowBlurRadius = 24; shadow.shadowOffset = NSSize(width: 0, height: -10)
shadow.shadowColor = NSColor.black.withAlphaComponent(0.45)
NSGraphicsContext.saveGraphicsState(); shadow.set()
let shape = NSBezierPath(roundedRect: body, xRadius: 185, yRadius: 185)
NSColor.black.setFill(); shape.fill()
NSGraphicsContext.restoreGraphicsState()

NSGraphicsContext.saveGraphicsState()
shape.addClip()
NSGradient(colors: [NSColor(red: 0.13, green: 0.0, blue: 0.0, alpha: 1), NSColor(red: 0.02, green: 0, blue: 0, alpha: 1)])!
    .draw(in: shape, relativeCenterPosition: .zero)
// красное свечение за радужкой
NSGradient(colors: [NSColor(red: 1, green: 0.1, blue: 0.05, alpha: 0.55), NSColor(red: 1, green: 0, blue: 0, alpha: 0)])!
    .draw(fromCenter: NSPoint(x: 512, y: 512), radius: 0, toCenter: NSPoint(x: 512, y: 512), radius: 330, options: [])

// ---------- сцена (координаты -1…1 по телу иконки) ----------
func hash(_ x: Double, _ y: Double) -> Double { let h = sin(x * 127.1 + y * 311.7) * 43758.5453; return h - floor(h) }
func noise(_ x: Double, _ y: Double) -> Double {
    let ix = floor(x), iy = floor(y); var fx = x - ix, fy = y - iy
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
    let a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1)
    return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy
}
func smooth(_ e0: Double, _ e1: Double, _ x: Double) -> Double { let t = max(0, min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t) }

/// Возвращает (яркость 0…1, белизна 0…1)
func scene(_ x: Double, _ y: Double) -> (Double, Double) {
    let R = 0.44, rad = hypot(x, y)
    var v = 0.07 + 0.05 * noise(x * 20, y * 20)
    v += 0.25 * smooth(0.012, 0, abs(rad - 0.86))
    var white = 0.0
    let xn = x / 0.93
    if abs(xn) < 1 {
        let lid = 0.52 * pow(max(1 - xn * xn, 0), 0.75)
        if abs(y) < lid {
            v = (0.5 - 0.32 * xn * xn) * (0.45 + 0.55 * smooth(0, 0.12, lid - y)); white = 0.85
            let rho = rad / R, a = atan2(y, x)
            if rho < 1 {
                white = 0
                var base = 0.72 + 0.22 * noise(a * 9, rho * 3)
                base -= 0.4 * smooth(0.84, 0.95, rho) * smooth(1.02, 0.96, rho)
                let sp = sin(7 * a + 8 * log(max(rho, 0.05)))
                let blade = smooth(0.45, 0.8, sp) * smooth(0.28, 0.4, rho) * smooth(1, 0.86, rho)
                let edge = (smooth(0.25, 0.42, sp) - smooth(0.42, 0.58, sp)) * smooth(0.28, 0.4, rho) * smooth(1, 0.86, rho)
                v = base * (1 - 0.97 * blade) + 0.5 * edge
                if rho < 0.24 { v = 0 }
                v += 0.45 * smooth(0.05, 0, abs(rho - 0.27))
                let h = hypot(x / R + 0.38, y / R - 0.42)
                white = h < 0.16 ? 1 : 0
                if h < 0.16 { v = 1 }
            }
            v *= 0.6 + 0.4 * smooth(0, 0.08, lid - y)
        }
        if abs(abs(y) - lid) < 0.02 { v = max(v, 0.85); white = max(white, 0.5) }
    }
    return (max(0, min(1, v)), white)
}

let ramp = Array(" .:-=+*#%@")
let cw: CGFloat = 10, ch: CGFloat = 17
let font = NSFont(name: "Menlo-Bold", size: ch * 0.95) ?? NSFont.monospacedSystemFont(ofSize: ch * 0.95, weight: .bold)
var y = body.minY
while y < body.maxY {
    var x = body.minX
    while x < body.maxX {
        let u = Double((x + cw / 2 - 512) / 412), w = Double((y + ch / 2 - 512) / 412)
        let (v, white) = scene(u, w)
        if v > 0.04 {
            let ch0 = ramp[min(ramp.count - 1, Int(v * Double(ramp.count)))]
            let red = NSColor(red: 1, green: 0.1, blue: 0.08, alpha: 1)
            let pale = NSColor(red: 1, green: 0.86, blue: 0.82, alpha: 1)
            let col = (red.blended(withFraction: CGFloat(white), of: pale) ?? red).withAlphaComponent(CGFloat(0.35 + 0.65 * v))
            NSString(string: String(ch0)).draw(at: NSPoint(x: x, y: y), withAttributes: [.font: font, .foregroundColor: col])
        }
        x += cw
    }
    y += ch
}
// тонкая кромка
NSColor(red: 1, green: 0.15, blue: 0.1, alpha: 0.35).setStroke()
shape.lineWidth = 6; shape.stroke()
NSGraphicsContext.restoreGraphicsState()
NSGraphicsContext.restoreGraphicsState()

try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
print("icon: \(out)")
