cask "designpod" do
  arch arm: "arm64"

  version "0.16.23"
  sha256 "1579017efd6aa1bd0bb611608f126965da89d02409386fbb7fe6676c50a1c34b"

  url "https://assets.bezier.top/releases/desktop/DesignPod-#{version}-#{arch}.dmg"
  name "DesignPod"
  desc "Local-first AI design workspace with canvas, skills, and multi-agent orchestration"
  homepage "https://github.com/zhu482/designpod"

  livecheck do
    url "https://assets.bezier.top/releases/desktop/latest-mac.yml"
    strategy :electron_builder
  end

  auto_updates true
  depends_on arch: :arm64

  app "DesignPod.app"

  zap trash: [
    "~/Library/Application Support/DesignPod",
    "~/Library/Application Support/odb",
    "~/Library/Caches/cc.designpod.desktop",
    "~/Library/Caches/odb-updater",
    "~/Library/Preferences/cc.designpod.desktop.plist",
    "~/Library/Saved Application State/cc.designpod.desktop.savedState",
  ]
end
