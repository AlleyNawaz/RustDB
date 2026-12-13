#!/usr/bin/env swift
// Generates the Data Foundry AppIcon.icns for RustDB.app using CoreGraphics + ImageIO + iconutil.
// Usage: swift scripts/macos/make-icon.swift <output-icns-path>

import CoreGraphics
import Foundation
import ImageIO

guard CommandLine.arguments.count == 2 else {
    fputs("Usage: make-icon.swift <output.icns>\n", stderr)
    exit(2)
}

let outputUrl = URL(fileURLWithPath: CommandLine.arguments[1])
let fm = FileManager.default
let tmpDir = URL(fileURLWithPath: "/tmp").appendingPathComponent("rustdb-icon-\(UUID().uuidString)")
let iconsetUrl = tmpDir.appendingPathComponent("AppIcon.iconset")

defer {
    try? fm.removeItem(at: tmpDir)
}

do {
    try fm.createDirectory(at: iconsetUrl, withIntermediateDirectories: true)
} catch {
    fputs("Failed to create iconset directory: \(error)\n", stderr)
    exit(1)
}

let srgb = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

func color(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1.0) -> CGColor {
    CGColor(colorSpace: srgb, components: [r / 255.0, g / 255.0, b / 255.0, a])!
}

func roundedRectPath(_ rect: CGRect, radius: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

func renderIcon(pixels: Int, scale: Int, to url: URL) -> Bool {
    let size = CGFloat(pixels)
    guard let ctx = CGContext(
        data: nil,
        width: pixels,
        height: pixels,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: srgb,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        return false
    }

    ctx.setShouldAntialias(true)
    ctx.setAllowsAntialiasing(true)
    ctx.interpolationQuality = .high

    // Top-down coordinates matching site/assets/favicon.svg.
    ctx.translateBy(x: 0, y: size)
    ctx.scaleBy(x: 1, y: -1)

    // Apple HIG macOS icon tile inset (~9.4% margin).
    let inset = size * 0.094
    let tile = CGRect(x: inset, y: inset, width: size - inset * 2.0, height: size - inset * 2.0)
    let tileRadius = tile.width * 0.225
    let tilePath = roundedRectPath(tile, radius: tileRadius)

    // Grounded drop shadow behind anodized tile.
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -size * 0.018),
        blur: size * 0.036,
        color: color(0, 0, 0, 0.40)
    )
    ctx.addPath(tilePath)
    ctx.setFillColor(color(11, 13, 17, 1.0))
    ctx.fillPath()
    ctx.restoreGState()

    // Anodized graphite body clipped to tile.
    ctx.saveGState()
    ctx.addPath(tilePath)
    ctx.clip()

    let bodyGrad = CGGradient(
        colorsSpace: srgb,
        colors: [
            color(28, 32, 41, 1.0),
            color(15, 17, 22, 1.0),
            color(9, 10, 12, 1.0),
        ] as CFArray,
        locations: [0.0, 0.52, 1.0]
    )!
    ctx.drawLinearGradient(
        bodyGrad,
        start: CGPoint(x: tile.midX, y: tile.minY),
        end: CGPoint(x: tile.midX, y: tile.maxY),
        options: []
    )

    // Subtle overhead studio sheen across top half.
    let sheenGrad = CGGradient(
        colorsSpace: srgb,
        colors: [
            color(255, 255, 255, 0.09),
            color(255, 255, 255, 0.0),
        ] as CFArray,
        locations: [0.0, 1.0]
    )!
    ctx.drawRadialGradient(
        sheenGrad,
        startCenter: CGPoint(x: tile.midX, y: tile.minY + tile.height * 0.14),
        startRadius: 0,
        endCenter: CGPoint(x: tile.midX, y: tile.minY + tile.height * 0.14),
        endRadius: tile.width * 0.65,
        options: []
    )

    // Recessed precision perimeter bevel.
    let bayInset = tile.width * 0.068
    let bayRect = tile.insetBy(dx: bayInset, dy: bayInset)
    let bayPath = roundedRectPath(bayRect, radius: tileRadius * 0.72)
    ctx.addPath(bayPath)
    ctx.setStrokeColor(color(50, 58, 72, 0.58))
    ctx.setLineWidth(max(1.0, size * 0.004))
    ctx.strokePath()

    // Four titanium datum pins echoing the 3D Data Core alignment rods.
    if pixels >= 64 {
        let pinR = max(1.2, size * 0.013)
        let pinOff = tile.width * 0.142
        let pins = [
            CGPoint(x: tile.minX + pinOff, y: tile.minY + pinOff),
            CGPoint(x: tile.maxX - pinOff, y: tile.minY + pinOff),
            CGPoint(x: tile.minX + pinOff, y: tile.maxY - pinOff),
            CGPoint(x: tile.maxX - pinOff, y: tile.maxY - pinOff),
        ]
        for pt in pins {
            let r = CGRect(x: pt.x - pinR, y: pt.y - pinR, width: pinR * 2, height: pinR * 2)
            ctx.setFillColor(color(74, 84, 102, 0.72))
            ctx.fillEllipse(in: r)
        }
    }

    // 3-layer Data Foundry brand mark (exact proportions of site/assets/favicon.svg).
    let markW = tile.width * 0.60
    let markX = tile.midX - markW * 0.5
    let slabH = tile.height * 0.132
    let gap = tile.height * 0.068
    let totalH = slabH * 3.0 + gap * 2.0
    let startY = tile.midY - totalH * 0.5
    let slabR = max(1.2, slabH * 0.24)

    // Layer 1 (Top): Brushed titanium/platinum query slab.
    let topRect = CGRect(x: markX, y: startY, width: markW, height: slabH)
    let topPath = roundedRectPath(topRect, radius: slabR)
    ctx.saveGState()
    ctx.addPath(topPath)
    ctx.clip()
    let topGrad = CGGradient(
        colorsSpace: srgb,
        colors: [color(248, 247, 244, 1.0), color(214, 212, 206, 1.0)] as CFArray,
        locations: [0.0, 1.0]
    )!
    ctx.drawLinearGradient(
        topGrad,
        start: CGPoint(x: topRect.midX, y: topRect.minY),
        end: CGPoint(x: topRect.midX, y: topRect.maxY),
        options: []
    )
    ctx.restoreGState()

    // Layer 2 (Middle): Machined copper index slab + cyan signal notch.
    let midY = startY + slabH + gap
    let notchGap = max(2.0, markW * 0.06)
    let notchW = markW * 0.19
    let copperW = markW - notchW - notchGap
    let midRect = CGRect(x: markX, y: midY, width: copperW, height: slabH)
    let midPath = roundedRectPath(midRect, radius: slabR)
    ctx.saveGState()
    ctx.addPath(midPath)
    ctx.clip()
    let copperGrad = CGGradient(
        colorsSpace: srgb,
        colors: [color(255, 148, 108, 1.0), color(255, 120, 73, 1.0), color(206, 74, 34, 1.0)] as CFArray,
        locations: [0.0, 0.45, 1.0]
    )!
    ctx.drawLinearGradient(
        copperGrad,
        start: CGPoint(x: midRect.midX, y: midRect.minY),
        end: CGPoint(x: midRect.midX, y: midRect.maxY),
        options: []
    )
    ctx.restoreGState()

    // Telemetry cyan signal block on middle layer.
    let cyanRect = CGRect(x: markX + copperW + notchGap, y: midY, width: notchW, height: slabH)
    let cyanPath = roundedRectPath(cyanRect, radius: slabR)
    ctx.saveGState()
    ctx.addPath(cyanPath)
    ctx.clip()
    let cyanGrad = CGGradient(
        colorsSpace: srgb,
        colors: [color(134, 224, 236, 1.0), color(98, 199, 213, 1.0), color(52, 146, 162, 1.0)] as CFArray,
        locations: [0.0, 0.5, 1.0]
    )!
    ctx.drawLinearGradient(
        cyanGrad,
        start: CGPoint(x: cyanRect.midX, y: cyanRect.minY),
        end: CGPoint(x: cyanRect.midX, y: cyanRect.maxY),
        options: []
    )
    ctx.restoreGState()

    // Layer 3 (Base): Single-file RUSTDB01 steel storage plinth.
    let baseY = midY + slabH + gap
    let baseRect = CGRect(x: markX, y: baseY, width: markW, height: slabH)
    let basePath = roundedRectPath(baseRect, radius: slabR)
    ctx.saveGState()
    ctx.addPath(basePath)
    ctx.clip()
    let baseGrad = CGGradient(
        colorsSpace: srgb,
        colors: [color(114, 124, 142, 1.0), color(74, 82, 96, 1.0)] as CFArray,
        locations: [0.0, 1.0]
    )!
    ctx.drawLinearGradient(
        baseGrad,
        start: CGPoint(x: baseRect.midX, y: baseRect.minY),
        end: CGPoint(x: baseRect.midX, y: baseRect.maxY),
        options: []
    )
    ctx.restoreGState()

    ctx.restoreGState() // end tile clip

    // Precision outer chamfer rim stroke.
    ctx.addPath(tilePath)
    ctx.setStrokeColor(color(76, 86, 104, 0.85))
    ctx.setLineWidth(max(1.0, size * 0.011))
    ctx.strokePath()

    guard let image = ctx.makeImage(),
          let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil) else {
        return false
    }
    let dpi = 72 * scale
    let props: [CFString: Any] = [
        kCGImagePropertyDPIWidth: dpi,
        kCGImagePropertyDPIHeight: dpi,
    ]
    CGImageDestinationAddImage(dest, image, props as CFDictionary)
    return CGImageDestinationFinalize(dest)
}

let specs: [(String, Int, Int)] = [
    ("icon_16x16.png", 16, 1),
    ("icon_16x16@2x.png", 32, 2),
    ("icon_32x32.png", 32, 1),
    ("icon_32x32@2x.png", 64, 2),
    ("icon_128x128.png", 128, 1),
    ("icon_128x128@2x.png", 256, 2),
    ("icon_256x256.png", 256, 1),
    ("icon_256x256@2x.png", 512, 2),
    ("icon_512x512.png", 512, 1),
    ("icon_512x512@2x.png", 1024, 2),
]

for (filename, px, scale) in specs {
    if !renderIcon(pixels: px, scale: scale, to: iconsetUrl.appendingPathComponent(filename)) {
        fputs("Failed to render \(filename)\n", stderr)
        exit(1)
    }
}

let proc = Process()
proc.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
proc.arguments = ["-c", "icns", iconsetUrl.path, "-o", outputUrl.path]
do {
    try proc.run()
    proc.waitUntilExit()
} catch {
    fputs("Failed to invoke iconutil: \(error)\n", stderr)
    exit(1)
}

if proc.terminationStatus != 0 {
    fputs("iconutil exited with status \(proc.terminationStatus)\n", stderr)
    exit(proc.terminationStatus)
}
