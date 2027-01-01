; Ask My Model - PC installer (per-user, no admin rights).
; New install: copies the program, asks for the two sign-in IDs, creates app\bridge\.env from the template.
; Update: stops Ask My Model, backs up the previous program files, replaces only shipped files; never touches
;         .env, data, models, logs, settings backups or prepared visuals.
Unicode true
SetCompressor /SOLID lzma
ManifestDPIAware true

!define APP      "Ask My Model"
!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!ifndef BUILDROOT
  !define BUILDROOT "..\..\..\Build-Tools"   ; (18 Dec 2026) the shared build folder
!endif
!define PAYLOAD  "${BUILDROOT}\build\payload-pc"
!define PANEL    "Ask-My-Model-ControlPanel.exe"
!define UNKEY    "Software\Microsoft\Windows\CurrentVersion\Uninstall\AskMyModel-AI"
!define MUTEX    "Local\Ask-My-Model-ControlPanel"

Name "${APP}"
OutFile "${BUILDROOT}\out\Ask-My-Model-PC-Setup.exe"
InstallDir "$LOCALAPPDATA\Ask-My-Model"
RequestExecutionLevel user
BrandingText "Ask My Model ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Ask My Model"
VIAddVersionKey "FileDescription" "Ask My Model PC edition setup"
VIAddVersionKey "CompanyName" "Ask My Model"
VIAddVersionKey "LegalCopyright" "Ask My Model"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "..\panel\app.ico"
!define MUI_UNICON "..\panel\app.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Ask My Model ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "This installs Ask My Model for your Windows account only. No administrator rights are needed and nothing outside its own folder is changed.$\r$\n$\r$\nIf Ask My Model is already installed, it is updated: your settings, data, logs and prepared visuals are kept, and the previous version is backed up.$\r$\n$\r$\nClick Next to continue."
!define MUI_LICENSEPAGE_TEXT_TOP "Please read this before installing."
!define MUI_LICENSEPAGE_BUTTON "&I understand"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PANEL}"
!define MUI_FINISHPAGE_RUN_TEXT "Open the Ask My Model Control Panel"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\docs\PC-Guide.html"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Open the guide"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${PAYLOAD}\licenses\READ-ME-FIRST.txt"
Page custom SignInPage SignInLeave
!insertmacro MUI_PAGE_INSTFILES
!define MUI_PAGE_CUSTOMFUNCTION_PRE FinishPre
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var ClientId
Var TenantId
Var hClient
Var hTenant
Var OldVersion
Var BackupDir
Var LogH
Var Stamp
Var InstallOk
Var tD
Var tM
Var tY
Var tW
Var tH
Var tMi
Var tS

; ---------------------------------------------------------------------------------------------- helpers
!macro LogLine text
  FileOpen $LogH "$INSTDIR\logs\install.log" a
  FileSeek $LogH 0 END
  ${GetTime} "" "L" $tD $tM $tY $tW $tH $tMi $tS
  FileWrite $LogH "$tY-$tM-$tD $tH:$tMi:$tS  Setup ${VERSION}: ${text}$\r$\n"
  FileClose $LogH
!macroend

!macro MirrorDir rel
  nsExec::ExecToLog 'robocopy "$R8\${rel}" "$INSTDIR\${rel}" /MIR /R:3 /W:2 /NP /NFL /NDL'
  Pop $R6
  ${If} $R6 == "error"
  ${OrIf} $R6 >= 8
    StrCpy $R7 $R6
  ${EndIf}
!macroend

Function IsGuid   ; in: $R0  out: $R1 = 1 when it looks like a GUID
  StrCpy $R1 0
  StrLen $R2 $R0
  ${If} $R2 != 36
    Return
  ${EndIf}
  StrCpy $R3 0
  ${Do}
    StrCpy $R4 $R0 1 $R3
    ${If} $R3 == 8
    ${OrIf} $R3 == 13
    ${OrIf} $R3 == 18
    ${OrIf} $R3 == 23
      ${If} $R4 != "-"
        Return
      ${EndIf}
    ${Else}
      StrCpy $R5 "0123456789abcdefABCDEF"
      StrCpy $R6 0
      StrCpy $R7 0
      ${Do}
        StrCpy $R8 $R5 1 $R6
        ${If} $R8 == $R4
          StrCpy $R7 1
          ${Break}
        ${EndIf}
        IntOp $R6 $R6 + 1
      ${LoopUntil} $R6 >= 22
      ${If} $R7 == 0
        Return
      ${EndIf}
    ${EndIf}
    IntOp $R3 $R3 + 1
  ${LoopUntil} $R3 >= 36
  StrCpy $R1 1
FunctionEnd

Function CheckPanelClosed
  ${Do}
    System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "${MUTEX}") p .r1'
    ${If} $1 P= 0
      ${Break}
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r1)'
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "The Ask My Model Control Panel is open. Close it (choose 'Yes - stop Ask My Model and close' if asked), then click Retry." /SD IDCANCEL IDRETRY +2
    Abort
  ${Loop}
FunctionEnd

; silent install for IT or tests:  Ask-My-Model-PC-Setup.exe /S /CLIENT=<guid> /TENANT=<guid>
Function .onInit
  StrCpy $InstallOk 0
  ; the Control Panel needs .NET Framework 4.7.2 or later (built into Windows 10 1803+ and Windows 11)
  ReadRegDWORD $R0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $R0 == ""
  ${OrIf} $R0 < 461808
    MessageBox MB_ICONSTOP "Ask My Model needs Microsoft .NET Framework 4.7.2 or later, which this PC does not have. Install it from Microsoft (or update Windows), then run Setup again." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/CLIENT=" $ClientId
  ${GetOptions} $0 "/TENANT=" $TenantId
  ; a silent NEW install needs both IDs, checked before anything is copied
  ${If} ${Silent}
  ${AndIfNot} ${FileExists} "$INSTDIR\app\bridge\.env"
    StrCpy $R0 $ClientId
    Call IsGuid
    StrCpy $R9 $R1
    StrCpy $R0 $TenantId
    Call IsGuid
    ${If} $R9 != 1
    ${OrIf} $R1 != 1
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${EndIf}
FunctionEnd

Function FinishPre
  ${If} $InstallOk != 1
    Abort   ; no "open the panel" after a failed install
  ${EndIf}
FunctionEnd

; ---------------------------------------------------------------------------------------------- sign-in page
Function SignInPage
  ${If} ${FileExists} "$INSTDIR\app\bridge\.env"
    Abort   ; existing settings are kept: nothing to ask
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "Microsoft sign-in settings" "The two IDs of your app registration"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 40u "Viewers of your reports sign in with their own Microsoft account through your organisation's Ask My Model app registration. Enter its two IDs (they are not passwords). The person who sent you this installer has them."
  Pop $0
  ${NSD_CreateLabel} 0 48u 100% 10u "Application (client) ID:"
  Pop $0
  ${NSD_CreateText} 0 60u 100% 12u $ClientId
  Pop $hClient
  ${NSD_CreateLabel} 0 82u 100% 10u "Directory (tenant) ID:"
  Pop $0
  ${NSD_CreateText} 0 94u 100% 12u $TenantId
  Pop $hTenant
  ${NSD_CreateLabel} 0 116u 100% 20u "Both look like 12345678-abcd-1234-abcd-1234567890ab. They are saved in this install's own settings file."
  Pop $0
  nsDialogs::Show
FunctionEnd

Function SignInLeave
  ${NSD_GetText} $hClient $ClientId
  ${NSD_GetText} $hTenant $TenantId
  StrCpy $R0 $ClientId
  Call IsGuid
  ${If} $R1 != 1
    MessageBox MB_ICONEXCLAMATION "The Application (client) ID is not in the right form (8-4-4-4-12 letters and digits)."
    Abort
  ${EndIf}
  StrCpy $R0 $TenantId
  Call IsGuid
  ${If} $R1 != 1
    MessageBox MB_ICONEXCLAMATION "The Directory (tenant) ID is not in the right form (8-4-4-4-12 letters and digits)."
    Abort
  ${EndIf}
FunctionEnd

; ---------------------------------------------------------------------------------------------- install
Section "Ask My Model" SecMain
  SetShellVarContext current
  CreateDirectory "$INSTDIR\logs"
  ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
  StrCpy $Stamp "$2$1$0-$4$5$6"
  ReadINIStr $OldVersion "$INSTDIR\config\install.txt" "install" "version"

  ; 1. everything is unpacked to a staging folder first: if that fails, the installed version is untouched
  StrCpy $R8 "$INSTDIR\.staging"
  RMDir /r "$R8"
  ClearErrors
  SetOutPath "$R8"
  File /r "${PAYLOAD}\*.*"
  ${If} ${Errors}
    SetOutPath "$INSTDIR"
    RMDir /r "$R8"
    !insertmacro LogLine "unpacking FAILED; nothing was changed"
    MessageBox MB_ICONSTOP "Setup could not unpack its files (disk full or blocked by antivirus?). Nothing was changed." /SD IDOK
    Abort
  ${EndIf}
  SetOutPath "$INSTDIR"

  ; 2. an update: stop Ask My Model and back up the previous program files (not settings, data, logs or visuals)
  ${If} ${FileExists} "$INSTDIR\${PANEL}"
    DetailPrint "Updating Ask My Model $OldVersion to ${VERSION}"
    !insertmacro LogLine "update from $OldVersion started"
    Call CheckPanelClosed
    DetailPrint "Stopping Ask My Model..."
    ExecWait '"$INSTDIR\${PANEL}" --stop-all' $R7
    !insertmacro LogLine "stop-all exit code $R7"
    StrCpy $BackupDir "$INSTDIR\backups\$Stamp-v$OldVersion"
    DetailPrint "Backing up the previous version to backups\$Stamp-v$OldVersion"
    nsExec::ExecToLog 'robocopy "$INSTDIR" "$BackupDir" /E /R:1 /W:1 /NP /NFL /NDL /XD backups logs models data stamped .staging /XF .env .env.tmp *.bak running.txt model-verified.txt'
    Pop $R7
    ${If} $R7 == "error"
    ${OrIf} $R7 >= 8
      RMDir /r "$R8"
      !insertmacro LogLine "backup FAILED (robocopy $R7); update cancelled, nothing changed"
      MessageBox MB_ICONSTOP "The previous version could not be backed up, so nothing was changed. See logs\install.log." /SD IDOK
      Abort
    ${EndIf}
    !insertmacro LogLine "previous version backed up to backups\$Stamp-v$OldVersion"
  ${Else}
    !insertmacro LogLine "new install in $INSTDIR"
  ${EndIf}

  ; 3. copy from staging; folders that only hold shipped files are mirrored (files a new version dropped go too)
  nsExec::Exec 'attrib -R "$INSTDIR\*" /S /D'
  Pop $R7
  DetailPrint "Copying program files..."
  nsExec::ExecToLog 'robocopy "$R8" "$INSTDIR" /E /R:3 /W:2 /NP /NFL /NDL'
  Pop $R7
  ${If} $R7 != "error"
  ${AndIf} $R7 < 8
    !insertmacro MirrorDir "app\bridge\src"
    !insertmacro MirrorDir "app\bridge\scripts"
    !insertmacro MirrorDir "app\bridge\node_modules"
    !insertmacro MirrorDir "runtime"
    !insertmacro MirrorDir "tools"
    !insertmacro MirrorDir "visual\original"
    !insertmacro MirrorDir "visual\address"
    !insertmacro MirrorDir "licenses"
    !insertmacro MirrorDir "docs"
  ${EndIf}
  RMDir /r "$R8"
  ${If} $R7 == "error"
  ${OrIf} $R7 >= 8
    !insertmacro LogLine "copying files FAILED (robocopy $R7)"
    ${If} $BackupDir != ""
      DetailPrint "Copy failed: restoring the previous version..."
      nsExec::ExecToLog 'robocopy "$BackupDir" "$INSTDIR" /E /R:3 /W:2 /NP /NFL /NDL'
      Pop $R6
      ${If} $R6 != "error"
      ${AndIf} $R6 < 8
        !insertmacro LogLine "previous version restored from the backup (robocopy $R6)"
        MessageBox MB_ICONSTOP "The update could not copy its files. The previous version was restored. See logs\install.log." /SD IDOK
      ${Else}
        !insertmacro LogLine "RESTORE FAILED (robocopy $R6): copy backups\$Stamp-v$OldVersion back by hand or run Setup again"
        MessageBox MB_ICONSTOP "The update could not copy its files, and restoring the previous version also failed. Restart the PC and run Setup again. Your settings are kept. See logs\install.log." /SD IDOK
      ${EndIf}
    ${Else}
      MessageBox MB_ICONSTOP "Setup could not copy its files. See logs\install.log." /SD IDOK
    ${EndIf}
    Abort
  ${EndIf}
  !insertmacro LogLine "program files copied"
  CreateDirectory "$INSTDIR\visual\stamped"
  CreateDirectory "$INSTDIR\config\backups"

  ; 4. first install only: the settings file, from the template
  ${IfNot} ${FileExists} "$INSTDIR\app\bridge\.env"
    ExecWait '"$INSTDIR\${PANEL}" --create-env $ClientId $TenantId' $R7
    ${If} $R7 != 0
      !insertmacro LogLine "settings file NOT created (code $R7)"
      MessageBox MB_ICONSTOP "The settings file could not be created (code $R7). Run Setup again. See logs\install.log." /SD IDOK
      Abort
    ${EndIf}
  ${Else}
    !insertmacro LogLine "existing settings file kept unchanged"
  ${EndIf}

  ; 5. shipped program files read-only (protects against accidental edits; see the guide)
  nsExec::Exec 'attrib +R "$INSTDIR\app\bridge\*.js" /S'
  Pop $R7
  nsExec::Exec 'attrib +R "$INSTDIR\runtime\*" /S'
  Pop $R7
  nsExec::Exec 'attrib +R "$INSTDIR\tools\*" /S'
  Pop $R7
  nsExec::Exec 'attrib +R "$INSTDIR\visual\original\*" /S'
  Pop $R7

  ExecWait '"$INSTDIR\${PANEL}" --post-install ${VERSION}' $R7

  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Ask My Model"
  CreateShortcut "$SMPROGRAMS\Ask My Model\Ask My Model Control Panel.lnk" "$INSTDIR\${PANEL}"
  CreateShortcut "$SMPROGRAMS\Ask My Model\Ask My Model Guide.lnk" "$INSTDIR\docs\PC-Guide.html"
  CreateShortcut "$SMPROGRAMS\Ask My Model\Uninstall Ask My Model.lnk" "$INSTDIR\uninstall.exe"
  CreateShortcut "$DESKTOP\Ask My Model Control Panel.lnk" "$INSTDIR\${PANEL}"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "Ask My Model"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Ask My Model"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${PANEL}"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K /G=1" $0 $1 $2
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" $0
  !insertmacro LogLine "finished"
  StrCpy $InstallOk 1
SectionEnd

; ---------------------------------------------------------------------------------------------- uninstall
Function un.CheckPanelClosed
  ${Do}
    System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "${MUTEX}") p .r1'
    ${If} $1 P= 0
      ${Break}
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r1)'
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "The Ask My Model Control Panel is open. Close it, then click Retry." /SD IDCANCEL IDRETRY +2
    Abort
  ${Loop}
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  Call un.CheckPanelClosed
  DetailPrint "Stopping Ask My Model..."
  ExecWait '"$INSTDIR\${PANEL}" --stop-all' $0
  nsExec::Exec 'attrib -R "$INSTDIR\*" /S /D'
  Pop $0
  ; program files
  RMDir /r "$INSTDIR\.staging"
  RMDir /r "$INSTDIR\app\bridge\src"
  RMDir /r "$INSTDIR\app\bridge\scripts"
  RMDir /r "$INSTDIR\app\bridge\node_modules"
  Delete "$INSTDIR\app\bridge\server.js"
  Delete "$INSTDIR\app\bridge\package.json"
  Delete "$INSTDIR\app\bridge\package-lock.json"
  Delete "$INSTDIR\app\bridge\service.env.example"
  Delete "$INSTDIR\app\bridge\data\business-glossary.json"
  Delete "$INSTDIR\app\bridge\data\askmymodel-domain.json"
  Delete "$INSTDIR\app\bridge\data\english-words.txt"
  Delete "$INSTDIR\app\bridge\data\english-words.LICENSE.txt"
  Delete "$INSTDIR\app\bridge\data\glossaries\README.txt"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\tools"
  RMDir /r "$INSTDIR\visual\original"
  RMDir /r "$INSTDIR\visual\address"
  Delete "$INSTDIR\app\bridge\data\model-library.json"
  Delete "$INSTDIR\app\bridge\data\glossaries\van-sales.json"
  Delete "$INSTDIR\app\bridge\data\glossaries\merchandising.json"
  RMDir /r "$INSTDIR\licenses"
  RMDir /r "$INSTDIR\docs"
  Delete "$INSTDIR\config\install-manifest.txt"
  Delete "$INSTDIR\config\install.txt"
  Delete "$INSTDIR\config\running.txt"
  Delete "$INSTDIR\config\cloudflared-quick-tunnel.yml"
  Delete "$INSTDIR\config\model-verified.txt"
  Delete "$INSTDIR\${PANEL}"
  Delete "$INSTDIR\${PANEL}.config"
  Delete "$INSTDIR\uninstall.exe"
  Delete "$SMPROGRAMS\Ask My Model\*.lnk"
  RMDir "$SMPROGRAMS\Ask My Model"
  Delete "$DESKTOP\Ask My Model Control Panel.lnk"
  DeleteRegKey HKCU "${UNKEY}"
  ; your own files: kept unless you say otherwise
  MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION "Ask My Model has been removed.$\r$\n$\r$\nAlso delete your settings (.env), data, logs, update backups and prepared visuals in$\r$\n$INSTDIR ?$\r$\n$\r$\nChoose No to keep them (a later install picks them up again)." /SD IDNO IDYES deleteall
  DetailPrint "Your settings, data, logs and prepared visuals were kept in $INSTDIR"
  Goto done
  deleteall:
    RMDir /r "$INSTDIR"
  done:
SectionEnd
