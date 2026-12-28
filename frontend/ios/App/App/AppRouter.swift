import Foundation
import Capacitor

/// Which file answers an address. Each page of the website is a file of its own ("/coach" is
/// coach.html), while Capacitor's own router gives every page index.html, which is Today.
/// frontend/scripts/app-files.mjs has the same rule for the tests on a computer: change both.
struct AppRouter: Router {
    var basePath: String = ""

    func route(for path: String) -> String {
        let page = path.split(separator: "/").joined(separator: "/")
        if page.isEmpty { return basePath + "/index.html" }
        if !URL(fileURLWithPath: page).pathExtension.isEmpty { return basePath + "/" + page }
        let file = basePath + "/" + page + ".html"
        if FileManager.default.fileExists(atPath: file) { return file }
        return basePath + (page.hasPrefix("demo/") ? "/demo/not-here.html" : "/404.html")
    }
}
