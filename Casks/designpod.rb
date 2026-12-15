cask "designpod" do
  arch arm: "arm64"

  version "0.16.8"
  sha256 "219944f7459f7ea9024721b28a9c0c0e96132c93e575ba8f2bde00492df6901a"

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
