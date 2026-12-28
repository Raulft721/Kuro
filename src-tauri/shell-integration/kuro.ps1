# Integración de shell de Kuro para PowerShell (5.1 y 7).
# Kuro lo inyecta al abrir la shell, después del perfil del usuario: no toca el perfil.
# Envuelve la función `prompt` para mandar las marcas que lee la terminal:
#   OSC 133;A  empieza el prompt          OSC 133;B  empieza lo que escribe el usuario
#   OSC 133;C  se ejecuta el comando      OSC 133;D;<código>  terminó el comando
#   OSC 7;file://<equipo>/<carpeta>  carpeta actual
# El prompt del usuario se pinta igual que antes.
# Comandos propios de Kuro (`ver`, `fase`): mandan OSC 7777;<comando>;<carpeta>;<argumentos>
# y es Kuro quien hace el trabajo (no hay procesos extra).

if ($global:__KuroShellIntegration) { return }
$global:__KuroShellIntegration = $true

$global:__KuroOriginalPrompt = $function:prompt
$global:__KuroLastHistoryId = -1
$global:__KuroLastError = $null
$global:__KuroCommandsSent = $false

function global:__KuroOsc([string]$body) {
    return [string][char]27 + ']' + $body + [string][char]7
}

# Nombres que se pueden ejecutar (PATH, cmdlets, alias y funciones), para "¿Quisiste
# decir…?". Cuesta unos cientos de ms: solo se manda la primera vez que un comando no
# existe. Las carpetas del PATH se leen directamente: pedírselas a PowerShell
# (`GetCommandName`) da lo mismo y tarda unas cuatro veces más.
function global:__KuroSendCommands {
    $found = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($command in Get-Command -CommandType Cmdlet, Alias, Function -ErrorAction SilentlyContinue) {
        [void]$found.Add($command.Name)
    }
    $extensions = "$env:PATHEXT;.PS1".Split(';')
    foreach ($entry in "$env:Path".Split(';')) {
        if (-not $entry.Trim()) { continue }
        # Una carpeta del PATH que no se puede leer no corta la lista ni deja rastro en `$Error`.
        try {
            $dir = [System.IO.Path]::Combine($PWD.ProviderPath, $entry.Trim())
            if (-not [System.IO.Directory]::Exists($dir)) { continue }
            foreach ($file in [System.IO.Directory]::GetFiles($dir)) {
                if ($extensions -contains [System.IO.Path]::GetExtension($file)) {
                    [void]$found.Add([System.IO.Path]::GetFileName($file))
                }
            }
        } catch { $global:Error.RemoveAt(0) }
    }
    # Sin repetidos y en trozos de unos 8 KB, para no mandar una secuencia enorme.
    $names = @([string[]]$found -match '^[\w.-]+$')
    for ($i = 0; $i -lt $names.Count; $i += 500) {
        $chunk = $names[$i..[Math]::Min($i + 499, $names.Count - 1)] -join ' '
        [Console]::Write((__KuroOsc "7777;commands;;$chunk"))
    }
}

function global:prompt {
    # Lo primero: leer el resultado del último comando antes de que nada lo cambie.
    $ok = $global:?
    $lastExit = $global:LASTEXITCODE
    $lastError = $global:Error[0]

    $marks = ''
    $last = Get-History -Count 1
    $lastId = if ($last) { $last.Id } else { 0 }
    if ($global:__KuroLastHistoryId -ne -1) {
        if ($lastId -ne $global:__KuroLastHistoryId) {
            # Un comando nativo que falla deja su código en LASTEXITCODE; un cmdlet, solo $? = $false.
            $code = 0
            if (-not $ok) {
                $code = if ($lastExit -is [int] -and $lastExit -ne 0) { $lastExit } else { 1 }
            }
            # Comando que no existe: se dice cuál (antes de la marca D, que cierra su bloque).
            if (-not $ok -and $lastError -is [System.Management.Automation.ErrorRecord] -and
                $lastError.FullyQualifiedErrorId -eq 'CommandNotFoundException' -and
                -not [object]::ReferenceEquals($lastError, $global:__KuroLastError)) {
                if (-not $global:__KuroCommandsSent) {
                    $global:__KuroCommandsSent = $true
                    __KuroSendCommands
                }
                [Console]::Write((__KuroOsc "7777;notfound;;$($lastError.TargetObject)"))
            }
            $marks += __KuroOsc "133;D;$code"
        } else {
            # Enter sin comando: termina el "bloque" vacío sin código.
            $marks += __KuroOsc '133;D'
        }
    }
    $global:__KuroLastHistoryId = $lastId

    if ($PWD.Provider.Name -eq 'FileSystem') {
        $path = $PWD.ProviderPath -replace '\\', '/'
        $segments = $path.Split('/') | ForEach-Object { [Uri]::EscapeDataString($_) }
        $marks += __KuroOsc ("7;file://" + $env:COMPUTERNAME + '/' + ($segments -join '/'))
    }
    $marks += __KuroOsc '133;A'

    # El prompt original; después se restaura LASTEXITCODE por si lo cambia.
    $text = if ($global:__KuroOriginalPrompt) { & $global:__KuroOriginalPrompt } else { "PS $($PWD.Path)> " }
    if ($null -ne $lastExit) { $global:LASTEXITCODE = $lastExit }
    $global:__KuroLastError = $global:Error[0]

    return $marks + ($text -join '') + (__KuroOsc '133;B')
}

# Historial de PSReadLine: se sube el límite (solo en esta sesión) y se dice a Kuro dónde
# está el archivo (OSC 7777;history;;<ruta>), de donde salen las sugerencias en gris.
if (Get-Command Get-PSReadLineOption -ErrorAction SilentlyContinue) {
    # Las pruebas de Kuro usan un historial aparte para no tocar el del usuario.
    if ($env:KURO_HISTORY_PATH) { Set-PSReadLineOption -HistorySavePath $env:KURO_HISTORY_PATH }
    $options = Get-PSReadLineOption
    $limit = $env:KURO_HISTORY_LIMIT -as [int]
    if ($limit) {
        # PSReadLine 2.0 vuelve a tomar el límite de esta variable al leer la primera línea.
        # Solo se sube: si el perfil ya tenía uno mayor, se respeta.
        $limit = [Math]::Max($limit, $global:MaximumHistoryCount)
        $global:MaximumHistoryCount = $limit
        if ($options.MaximumHistoryCount -lt $limit) { Set-PSReadLineOption -MaximumHistoryCount $limit }
    }
    # Las sugerencias las dibuja Kuro: las de PSReadLine 2.1+ se apagan para que no salgan dos.
    if ($options.PSObject.Properties['PredictionSource']) { Set-PSReadLineOption -PredictionSource None }
    [Console]::Write((__KuroOsc "7777;history;;$($options.HistorySavePath)"))

    # Tras un cambio de tamaño, Kuro manda Ctrl+Alt+Shift+F12 antes de lo que se teclee (`promptSync.ts`):
    # PSReadLine no siempre ve que el prompt se ha movido y escribiría donde estaba. Se le dice
    # dónde empieza ahora la línea, contando hacia atrás desde el cursor.
    Set-PSReadLineKeyHandler -Key 'Ctrl+Alt+Shift+F12' -BriefDescription KuroSync -ScriptBlock {
        try {
            $text = $null
            $cursor = 0
            [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$text, [ref]$cursor)
            # Con varias líneas o letras que pueden ocupar dos columnas, la cuenta no vale.
            if ($text -match '[\n\u1100-\uffff]') { return }
            $width = [Console]::BufferWidth
            $start = [Console]::CursorTop * $width + [Console]::CursorLeft - $cursor
            if ($start -lt 0) { return }
            $type = [Microsoft.PowerShell.PSConsoleReadLine]
            $reader = $type.GetField('_singleton', 'NonPublic, Static').GetValue($null)
            $type.GetField('_initialX', 'NonPublic, Instance').SetValue($reader, $start % $width)
            $type.GetField('_initialY', 'NonPublic, Instance').SetValue($reader, [int][Math]::Floor($start / $width))
        } catch { $global:Error.RemoveAt(0) } # otra versión de PSReadLine: se queda como estaba
    }
}

# OSC 133;C cuando PSReadLine devuelve la línea (justo antes de ejecutarla).
if (Get-Command PSConsoleHostReadLine -ErrorAction SilentlyContinue) {
    $global:__KuroOriginalReadLine = $function:PSConsoleHostReadLine
    function global:PSConsoleHostReadLine {
        $line = & $global:__KuroOriginalReadLine
        [Console]::Write((__KuroOsc '133;C'))
        return $line
    }
}

# `ver <archivo>`: abre el archivo en una pestaña de Kuro. Al ser una función con parámetro
# de ruta, Tab completa nombres de archivo.
function global:ver {
    [CmdletBinding()]
    param([Parameter(Position = 0, ValueFromRemainingArguments = $true)][string[]]$Path)
    $name = ($Path -join ' ').Trim()
    if (-not $name) { $name = 'PROGRESS.md' }
    # Si no existe, el error sale en rojo y el bloque queda marcado como fallido
    # (un error terminante de una función avanzada deja `$?` en falso).
    $isDir = Test-Path -LiteralPath $name -PathType Container
    if ($isDir -or -not (Test-Path -LiteralPath $name -PathType Leaf)) {
        $msg = if ($isDir) { "$name es una carpeta" } else { "No existe $name en esta carpeta" }
        $err = New-Object System.Management.Automation.ErrorRecord ([System.IO.FileNotFoundException]::new($msg)), 'KuroVer', ([System.Management.Automation.ErrorCategory]::ObjectNotFound), $name
        $PSCmdlet.ThrowTerminatingError($err)
    }
    $dir = if ($PWD.Provider.Name -eq 'FileSystem') { $PWD.ProviderPath } else { '' }
    [Console]::Write((__KuroOsc "7777;ver;$dir;$name"))
}

# `fase`: Kuro cambia esta secuencia por la línea `Fase 29/40 · nombre`.
function global:fase {
    $dir = if ($PWD.Provider.Name -eq 'FileSystem') { $PWD.ProviderPath } else { '' }
    [Console]::Write((__KuroOsc "7777;fase;$dir"))
}

# `probar`: ejecuta aquí el comando de "Arrancar" del CLAUDE.md de la carpeta (sección
# `## Comandos`, primera línea `- Arrancar` y lo que va entre comillas invertidas).
# Mismo criterio que `src-tauri/src/launch/mod.rs`.
function global:probar {
    [CmdletBinding()]
    param()
    $cmd = $null
    $file = if ($PWD.Provider.Name -eq 'FileSystem') { Join-Path $PWD.ProviderPath 'CLAUDE.md' } else { '' }
    if ($file -and (Test-Path -LiteralPath $file -PathType Leaf)) {
        $inSection = $false
        foreach ($line in [System.IO.File]::ReadLines($file)) {
            if ($line -match '^##(\s|$)') { $inSection = ($line.Trim() -ceq '## Comandos'); continue }
            if ($inSection -and $line -cmatch '^\s*- Arrancar') {
                if ($line -match '`([^`]+)`') { $cmd = $Matches[1].Trim() }
                break
            }
        }
    }
    if (-not $cmd) {
        $err = New-Object System.Management.Automation.ErrorRecord ([System.IO.FileNotFoundException]::new('No hay comando de arrancar en CLAUDE.md')), 'KuroProbar', ([System.Management.Automation.ErrorCategory]::ObjectNotFound), $null
        $PSCmdlet.ThrowTerminatingError($err)
    }
    Write-Host "▶ $cmd"
    Invoke-Expression $cmd
}

# Pestaña reabierta (`Ctrl+Shift+T`): enseña lo que tenía antes de cerrarla.
if ($env:KURO_PREVIOUS) {
    $file = $env:KURO_PREVIOUS.Trim('"')
    try { $Host.UI.Write([System.IO.File]::ReadAllText($file)); [System.IO.File]::Delete($file) } catch { }
    Remove-Item Env:KURO_PREVIOUS
    Remove-Variable file
}
