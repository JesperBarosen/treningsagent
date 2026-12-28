import SwiftUI
import Capacitor

struct CapacitorView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> CAPBridgeViewController {
        AppViewController()
    }

    func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

class AppViewController: CAPBridgeViewController {
    override func router() -> Router {
        AppRouter()
    }

    /// The start screen's colour stays until the page is drawn, so nothing flashes white in the dark.
    override func capacitorDidLoad() {
        let canvas = UIColor(named: "Canvas")
        view.backgroundColor = canvas
        webView?.isOpaque = false
        webView?.backgroundColor = canvas
        webView?.scrollView.backgroundColor = canvas
    }
}
