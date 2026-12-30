; UncensoredCode NSIS installer/uninstaller hooks.
; Stops both the desktop shell and its background daemon sidecar before
; overwriting or removing files so updates never fail with file-lock errors.

!macro StopUncensoredCodeDaemon
  ; 1. Ask Windows Restart Manager to shut down any process using our daemon binary.
  !insertmacro RestartManager_StartSession $R0
  ${If} $R0 != ""
    !insertmacro RestartManager_RegisterFile $R0 "$INSTDIR\uncensoredcode-daemon.exe"
    ${If} $0 = 0
      System::Call 'RSTRTMGR::RmGetList(p $R0, *i .r1, *i .r2, p 0, *i .r3) i .r0'
      ${If} $0 = ${ERROR_MORE_DATA}
        System::Call 'RSTRTMGR::RmShutdown(p $R0, i ${RmForceShutdown}, p 0) i .r0'
      ${EndIf}
    ${EndIf}
    !insertmacro RestartManager_EndSession $R0
  ${EndIf}

  ; 2. Fallback: force-kill any lingering daemon process tree (even if launched from another path).
  nsExec::ExecToStack 'taskkill.exe /F /T /IM uncensoredcode-daemon.exe'
  Pop $R1
  Pop $R2

  ; 3. Wait briefly until the daemon executable handle is fully released by Windows.
  ${If} ${FileExists} "$INSTDIR\uncensoredcode-daemon.exe"
    StrCpy $R3 0
    ${Do}
      ClearErrors
      FileOpen $R4 "$INSTDIR\uncensoredcode-daemon.exe" a
      ${IfNot} ${Errors}
        FileClose $R4
        ${Break}
      ${EndIf}
      IntOp $R3 $R3 + 1
      ${If} $R3 >= 10
        ${Break}
      ${EndIf}
      Sleep 300
      nsExec::ExecToStack 'taskkill.exe /F /T /IM uncensoredcode-daemon.exe'
      Pop $R1
      Pop $R2
    ${Loop}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; Stop desktop first so it cannot respawn the daemon mid-update.
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  !insertmacro StopUncensoredCodeDaemon
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Stop desktop first so it cannot respawn the daemon during uninstall.
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  !insertmacro StopUncensoredCodeDaemon
!macroend
