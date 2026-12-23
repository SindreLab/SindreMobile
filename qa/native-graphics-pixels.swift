import Foundation
import CoreGraphics
import ImageIO

typealias RGB = (Int, Int, Int)
enum Gate { case initial, noOutline, restored }
struct Scene {
    let name: String
    let marker: RGB
    let gate: Gate
    let isDark: Bool
}
let scenes = [
    Scene(name: "outline", marker: (243, 74, 18), gate: .initial, isDark: false),
    Scene(name: "unsupported-3d", marker: (21, 169, 110), gate: .noOutline, isDark: false),
    Scene(name: "without-svg-provider", marker: (240, 163, 16), gate: .noOutline, isDark: false),
    Scene(name: "restored", marker: (187, 52, 169), gate: .restored, isDark: false),
    Scene(name: "outline-dark", marker: (20, 191, 211), gate: .restored, isDark: true),
]

struct Stats {
    let count: Int
    let span: Int
    let width: Int
    let paper: Bool
    let marker: Int
}

// 只读模拟器原图。轮廓颜色来自共享主题；纸面和阶段标记确认不是上一帧或系统弹窗。
func outlineStats(_ path: String, scene: Scene) -> Stats {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        FileHandle.standardError.write(Data(("Not a native screenshot: " + path + "\n").utf8))
        exit(2)
    }
    let w = image.width, h = image.height
    let color = scene.isDark ? (179, 195, 255) : (36, 74, 189)
    var raw = [UInt8](repeating: 0, count: w * h * 4)
    return raw.withUnsafeMutableBytes { bytes in
        let context = CGContext(data: bytes.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        let pixels = bytes.bindMemory(to: UInt8.self)
        let paper = [h / 8, h * 7 / 8].allSatisfy { y in
            let at = (y * w + 4) * 4
            return (0..<3).allSatisfy { k in scene.isDark ? pixels[at + k] < 45 : pixels[at + k] > 230 }
        }
        var count = 0, left = w, right = 0, marker = 0
        for y in 0..<h {
            let edgeY = min(y, h - 1 - y) // 兼容上下两种位图坐标，从屏幕边缘测距。
            let nearMarkerY = edgeY > h / 20 && edgeY < h / 4
            for x in 0..<w {
                let i = (y * w + x) * 4
                let r = Int(pixels[i]), g = Int(pixels[i + 1]), b = Int(pixels[i + 2])
                if abs(r - color.0) + abs(g - color.1) + abs(b - color.2) < 51 {
                    count += 1
                    left = min(left, x)
                    right = max(right, x)
                }
                if nearMarkerY && x > w * 9 / 10 &&
                    abs(r - scene.marker.0) + abs(g - scene.marker.1) + abs(b - scene.marker.2) < 24 {
                    marker += 1
                }
            }
        }
        return Stats(count: count, span: max(0, right-left), width: w, paper: paper, marker: marker)
    }
}

func result(_ stats: Stats, scene: Scene, reference: Stats?) -> Bool {
    let broad = stats.span > stats.width / 2
    let rendered: Bool
    switch scene.gate {
    case .initial: rendered = stats.count > stats.width * 4 && broad
    case .noOutline: rendered = reference.map { stats.count < $0.count / 6 } ?? false
    case .restored:
        rendered = reference.map { stats.count >= $0.count * (scene.isDark ? 7 : 9) / 10 && broad } ?? false
    }
    let accepted = rendered && stats.paper && stats.marker >= 72
    // FileHandle 直接输出，失败也把计数和阶段证据交给 CI 留档。
    let line = "\(scene.name) accepted=\(accepted) count=\(stats.count) span=\(stats.span) width=\(stats.width) paper=\(stats.paper) marker=\(stats.marker) reference=\(reference?.count ?? 0)\n"
    FileHandle.standardOutput.write(Data(line.utf8))
    return accepted
}

let args = Array(CommandLine.arguments.dropFirst())
if args.first == "--sample" {
    guard (args.count == 3 || args.count == 4),
          let index = scenes.firstIndex(where: { $0.name == args[1] }),
          (index == 0) == (args.count == 3) else { exit(2) }
    let reference = index == 0 ? nil : outlineStats(args[3], scene: scenes[index == 4 ? 3 : 0])
    exit(result(outlineStats(args[2], scene: scenes[index]), scene: scenes[index], reference: reference) ? 0 : 1)
}

guard args.count == scenes.count else { exit(2) }
let frames = zip(args, scenes).map { outlineStats($0.0, scene: $0.1) }
let passes = scenes.indices.map { index in
    result(frames[index], scene: scenes[index], reference: index == 0 ? nil : frames[index == 4 ? 3 : 0])
}
exit(passes.allSatisfy { $0 } ? 0 : 1)
