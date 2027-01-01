; Ask My Model Server Panel - installer (1.2.0; per-user, no admin rights).
; Only the Server Panel: watch and manage Ask My Model servers over SSH, and prepare the Power BI visual on this PC.
; No AI, no Ollama, no local bridge, no tunnel program (they run on the server). On first start the panel copies the
; servers, keys and history of the full Ask My Model Control Panel on this Windows account, if there is one.
; Update: replaces the program files only; never touches config\servers (servers, keys, approval key, history),
; logs or prepared visuals. Uninstall: removes the program; asks before removing the servers, keys and history.
Unicode true
SetCompressor /SOLID lzma
ManifestDPIAware true

!define APP      "Ask My Model Server Panel"
!ifndef VERSION
  !define VERSION "1.2.0"
!endif
!ifndef BUILDROOT
  !define BUILDROOT "..\..\..\Build-Tools"   ; (18 Dec 2026) the shared build folder
!endif
!define PAYLOAD  "${BUILDROOT}\build\payload-serverpanel"
!define PANEL    "Ask-My-Model-ServerPanel.exe"
!define UNKEY    "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ask-My-Model-ServerPanel"
!define MUTEX    "Local\Ask-My-Model-ServerPanel"

Name "${APP}"
OutFile "${BUILDROOT}\out\Ask-My-Model-ServerPanel-Setup.exe"
InstallDir "$LOCALAPPDATA\Ask-My-Model-ServerPanel"
RequestExecutionLevel user
BrandingText "Ask My Model Server Panel ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Ask My Model Server Panel"
VIAddVersionKey "FileDescription" "Ask My Model Server Panel setup"
VIAddVersionKey "CompanyName" "Ask My Model"
VIAddVersionKey "LegalCopyright" "Ask My Model"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!include "MUI2.nsh"
!include "LogicLib.nsh"

!define MUI_ICON "..\panel\app.ico"
!define MUI_UNICON "..\panel\app.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Ask My Model Server Panel ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "This installs the Ask My Model Server Panel for your Windows account only. No administrator rights are needed.$\r$\n$\r$\nAsk My Model runs on the server: this panel only connects to it (encrypted), to watch it or, for admins, to manage it. Nothing of the AI is installed on this PC."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PANEL}"
!define MUI_FINISHPAGE_RUN_TEXT "Open the Ask My Model Server Panel"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function CheckPanelClosed
  ${Do}
    System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "${MUTEX}") p .r1'
    ${If} $1 P= 0
      ${Break}
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r1)'
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "The Ask My Model Server Panel is open. Close it, then click Retry." IDRETRY +2
    Abort
  ${Loop}
FunctionEnd
Function un.CheckPanelClosed
  ${Do}
    System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "${MUTEX}") p .r1'
    ${If} $1 P= 0
      ${Break}
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r1)'
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "The Ask My Model Server Panel is open. Close it, then click Retry." IDRETRY +2
    Abort
  ${Loop}
FunctionEnd

Section "Install"
  SetShellVarContext current
  Call CheckPanelClosed
  ; the program files only (config\servers, logs and visual\stamped are never written here)
  SetOutPath "$INSTDIR"
  File "${PAYLOAD}\${PANEL}"
  File "${PAYLOAD}\${PANEL}.config"
  SetOutPath "$INSTDIR\runtime\node"
  File /r "${PAYLOAD}\runtime\node\*.*"
  SetOutPath "$INSTDIR\tools"
  File /r "${PAYLOAD}\tools\*.*"
  RMDir /r "$INSTDIR\visual\original"
  SetOutPath "$INSTDIR\visual\original"
  File /r "${PAYLOAD}\visual\original\*.*"
  ; (1.4.0) the Ask My Model visual: its server address is typed in its Format pane (Visual address... saves it)
  RMDir /r "$INSTDIR\visual\address"
  SetOutPath "$INSTDIR\visual\address"
  File /r "${PAYLOAD}\visual\address\*.*"
  SetOutPath "$INSTDIR\licenses"
  File /r "${PAYLOAD}\licenses\*.*"
  SetOutPath "$INSTDIR\docs"
  File /r "${PAYLOAD}\docs\*.*"
  CreateDirectory "$INSTDIR\config"
  CreateDirectory "$INSTDIR\logs"
  SetOutPath "$INSTDIR"
  ; shortcuts and the uninstaller
  CreateDirectory "$SMPROGRAMS\Ask My Model"
  CreateShortcut "$SMPROGRAMS\Ask My Model\Ask My Model Server Panel.lnk" "$INSTDIR\${PANEL}"
  CreateShortcut "$DESKTOP\Ask My Model Server Panel.lnk" "$INSTDIR\${PANEL}"
  ; (1.5.0) the guide, found from the Start menu too
  CreateShortcut "$SMPROGRAMS\Ask My Model\Ask My Model Server Panel Guide.lnk" "$INSTDIR\docs\Server-Panel-Guide.html"
  WriteUninstaller "$INSTDIR\Uninstall-ServerPanel.exe"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Ask My Model"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${PANEL}"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall-ServerPanel.exe"'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Call un.CheckPanelClosed
  Delete "$INSTDIR\${PANEL}"
  Delete "$INSTDIR\${PANEL}.config"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\tools"
  RMDir /r "$INSTDIR\visual\original"
  RMDir /r "$INSTDIR\visual\address"
  RMDir /r "$INSTDIR\licenses"
  RMDir /r "$INSTDIR\docs"
  Delete "$SMPROGRAMS\Ask My Model\Ask My Model Server Panel.lnk"
  Delete "$SMPROGRAMS\Ask My Model\Ask My Model Server Panel Guide.lnk"
  RMDir "$SMPROGRAMS\Ask My Model"
  Delete "$DESKTOP\Ask My Model Server Panel.lnk"
  ; (the servers, keys, approval key and history stay unless the person says to remove them)
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also remove your servers, keys, approval key and history from this PC?$\r$\n$\r$\nChoose No to keep them for a later install (recommended)." IDNO keep
    RMDir /r "$INSTDIR\config"
    RMDir /r "$INSTDIR\logs"
    RMDir /r "$INSTDIR\visual"
  keep:
  Delete "$INSTDIR\Uninstall-ServerPanel.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
SectionEnd
