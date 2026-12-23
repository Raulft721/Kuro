; Ganchos del instalador NSIS de Tauri.

; Al desinstalar (no al actualizar) se ofrece quitar el hook de Claude Code, que si no
; seguiría llamando a un kuro.exe que ya no existe. En modo silencioso no se toca.
; La configuración de %APPDATA%\Kuro se queda.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    MessageBox MB_YESNO|MB_ICONQUESTION "¿Quitar también las entradas de Kuro en la configuración de Claude Code (~/.claude/settings.json)?$\n$\nAntes se guarda una copia de seguridad y no se cambia nada más." /SD IDNO IDNO kuro_keep_hook
      ClearErrors
      ExecWait '"$INSTDIR\kuro.exe" --uninstall-hook' $0
      ${If} ${Errors}
      ${OrIf} $0 <> 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "No se han podido quitar las entradas del hook (¿settings.json no es un JSON válido?). Bórralas a mano: son las que ejecutan kuro.exe --hook." /SD IDOK
      ${EndIf}
    kuro_keep_hook:
  ${EndIf}
!macroend
