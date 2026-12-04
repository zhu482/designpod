; electron-builder includes this file from buildResources in the Windows installer.

!macro customUnInstall
  ; Pages installed as apps start Open DesignBot itself, so their shortcuts and data go with it. An
  ; update also runs the uninstaller first; it keeps them.
  ${ifNot} ${isUpdated}
    RMDir /r "$APPDATA\Microsoft\Windows\Start Menu\Programs\Open DesignBot Apps"
    RMDir /r "$APPDATA\Open DesignBot Apps"
  ${endIf}
!macroend
