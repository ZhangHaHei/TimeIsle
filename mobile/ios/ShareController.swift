import UIKit
import UniformTypeIdentifiers

final class ShareController: UIViewController {
    private var started = false

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let attachments = items.flatMap { $0.attachments ?? [] }
        let types: [UTType] = [.image, .url, .plainText]
        for type in types {
            guard let provider = attachments.first(where: {
                $0.hasItemConformingToTypeIdentifier(type.identifier)
            }) else { continue }
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { value, _ in
                DispatchQueue.main.async {
                    self.save(value, type: type)
                }
            }
            return
        }
        failure()
    }

    private func save(_ value: NSSecureCoding?, type: UTType) {
        guard let root = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: "group.com.zhanghahei.timeisle"
        ) else { return failure() }
        var payload = ["title": "分享的图片", "note": ""]
        if type == .image {
            var image = value as? UIImage
            if let url = value as? URL, url.isFileURL,
               let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
               size <= 4194304 {
                image = UIImage(contentsOfFile: url.path)
            } else if let data = value as? Data, data.count <= 4194304 {
                image = UIImage(data: data)
            }
            guard let image = image, image.size.width * image.size.height * image.scale * image.scale <= 16000000,
                  let data = image.jpegData(compressionQuality: 0.82), data.count <= 4194304
                else { return failure() }
            payload["image"] = "data:image/jpeg;base64," + data.base64EncodedString()
        } else {
            let raw = (value as? URL)?.absoluteString ?? (value as? String) ?? ""
            let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty, text.utf8.count <= 32000 else { return failure() }
            let title = String(text.prefix(while: { !$0.isNewline }).prefix(80))
            payload["title"] = title
            if text != title { payload["note"] = text }
        }
        do {
            let dir = root.appendingPathComponent("incoming", isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let file = dir.appendingPathComponent(UUID().uuidString + ".json")
            try JSONSerialization.data(withJSONObject: payload).write(to: file, options: .atomic)
            extensionContext?.completeRequest(returningItems: nil)
        } catch {
            failure()
        }
    }

    private func failure() {
        let alert = UIAlertController(title: "未能保存到时光屿",
            message: "请检查共享容器和空间，或改用短文本、链接或 4 MB 以内的小图。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "返回", style: .cancel) { _ in
            self.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
        })
        present(alert, animated: true)
    }
}
