cask "designpod" do
  arch arm: "arm64"

  version "0.16.0"
  sha256 "5c51a795797e95af2e545e70a9eac1397a95ce6432132c11e948a382a347542f"

  url "https://assets.bezier.top/releases/desktop/DesignPod-#{version}-#{arch}.dmg",
      verified: "assets.bezier.top/releases/desktop/"
  name "DesignPod"
  desc "Local-first AI design workspace with canvas, skills, and multi-agent orchestration"
  homepage "https://github.com/zhu482/open-design-bot"

  livecheck do
    url "https://assets.bezier.top/releases/desktop/latest-mac.yml"
    strategy :electron_builder
  end

  auto_updates true
  depends_on arch: :arm64

  app "DesignPod.app"

  zap trash: [
    "~/Library/Application Support/DesignPod",
    "~/Library/Caches/cc.designpod.desktop",
    "~/Library/Preferences/cc.designpod.desktop.plist",
    "~/Library/Saved Application State/cc.designpod.desktop.savedState",
  ]
end
