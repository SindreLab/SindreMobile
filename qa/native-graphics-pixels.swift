import Foundation
import CoreGraphics
import ImageIO

// 只读模拟器原图。标注颜色来自共享主题；相对首屏比较，不能把全屏遮罩误当换页。
func outlineStats(_ path: String, dark: Bool = false) -> (count: Int, span: Int, width: Int, paper: Bool) {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        fatalError("Not a native screenshot: " + path)
    }
    let w = image.width, h = image.height
    let color = dark ? (179, 195, 255) : (36, 74, 189)
    var raw = [UInt8](repeating: 0, count: w * h * 4)
    return raw.withUnsafeMutableBytes { bytes in
        let context = CGContext(data: bytes.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        let pixels = bytes.bindMemory(to: UInt8.self)
        // 画布外两处纸面都应保持正常主题亮度；iOS 的二次确认遮罩不能通过。
        let paper = [h / 8, h * 7 / 8].allSatisfy { y in
            let at = (y * w + 4) * 4
            return (0..<3).allSatisfy { k in dark ? pixels[at + k] < 45 : pixels[at + k] > 230 }
        }
        var count = 0, left = w, right = 0
        for y in 0..<h {
            for x in 0..<w {
                let i = (y * w + x) * 4
                let r = Int(pixels[i]), g = Int(pixels[i + 1]), b = Int(pixels[i + 2])
                if abs(r - color.0) + abs(g - color.1) + abs(b - color.2) < 51 {
                    count += 1
                    left = min(left, x)
                    right = max(right, x)
                }
            }
        }
        return (count, max(0, right-left), w, paper)
    }
}

let names = Array(CommandLine.arguments.dropFirst())
precondition(names.count == 5)
let valid = outlineStats(names[0]), model = outlineStats(names[1])
let fallback = outlineStats(names[2]), restored = outlineStats(names[3])
let dark = outlineStats(names[4], dark: true)
print("NATIVE_OUTLINE_PIXELS \(valid), 3D_DEGRADED \(model), WITHOUT_SVG \(fallback), RESTORED \(restored), DARK \(dark)")
precondition([valid, model, fallback, restored, dark].allSatisfy { $0.paper }, "Unexpected dim or theme on app screen")
precondition(valid.count > valid.width * 4 && valid.span > valid.width / 2, "Initial outline not rendered")
precondition(model.count < valid.count / 6 && fallback.count < valid.count / 6, "Previous outline remained visible after switching state")
precondition(restored.count >= valid.count * 9 / 10 && restored.span > restored.width / 2, "Outline was not restored")
precondition(dark.count >= restored.count * 7 / 10 && dark.span > dark.width / 2, "Dark outline not rendered")
