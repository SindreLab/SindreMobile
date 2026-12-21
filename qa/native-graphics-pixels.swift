import Foundation
import CoreGraphics
import ImageIO

// 只读模拟器原图，核验浅色轮廓位于较宽区域；开启 3D 降级或缺少适配后不应画旧线。
func accentPixels(_ path: String) -> (count: Int, span: Int, width: Int) {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        fatalError("Not a native screenshot: " + path)
    }
    let w = image.width, h = image.height
    var raw = [UInt8](repeating: 0, count: w * h * 4)
    return raw.withUnsafeMutableBytes { bytes in
        let context = CGContext(data: bytes.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        let pixels = bytes.bindMemory(to: UInt8.self)
        var count = 0, left = w, right = 0
        for y in 0..<h {
            for x in 0..<w {
                let i = (y * w + x) * 4
                let r = Int(pixels[i]), g = Int(pixels[i + 1]), b = Int(pixels[i + 2])
                if abs(r - 36) + abs(g - 74) + abs(b - 189) < 51 {
                    count += 1
                    left = min(left, x)
                    right = max(right, x)
                }
            }
        }
        return (count, max(0, right-left), w)
    }
}

let names = Array(CommandLine.arguments.dropFirst())
precondition(names.count == 4)
let valid = accentPixels(names[0]), model = accentPixels(names[1])
let fallback = accentPixels(names[2]), restored = accentPixels(names[3])
print("NATIVE_OUTLINE_PIXELS \(valid), 3D_DEGRADED \(model), WITHOUT_SVG \(fallback), RESTORED \(restored)")
precondition(valid.count > 450 && valid.span > valid.width / 2)
precondition(model.count < valid.count / 6 && fallback.count < valid.count / 6)
precondition(restored.count > 450 && restored.span > restored.width / 2)
