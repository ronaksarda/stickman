// shell.run: PowerShell as the normal user. Never elevated: the wrapper checks that before anything else runs.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { answer, BrainError } from '../gemma';
import { judgeCommand } from '../policy';
import { rt, ToolError, type Tool } from './rt';

const TIMEOUT = 120_000;
const KEEP = 6000;

// Keys from .env live in this process. Commands do not get them.
const SECRETS = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'BRAIN_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID', 'SERPAPI_API_KEY', 'BROWSERBASE_API_KEY', 'BROWSERBASE_PROJECT_ID', 'MONGODB_URI', 'SENTRY_DSN', 'COUCH_WATCH_TOKEN', 'COUCH_PHONE_TOKEN'];

/** What a command may know: everything except his keys. */
export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRETS.includes(k)));

const HEAD = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ProgressPreference = 'SilentlyContinue'
$PSDefaultParameterValues['*:Encoding'] = 'utf8' # or Hindi in a file turns into ????
if (([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { 'refused: running as administrator'; exit 77 }
function Recycle([Parameter(Mandatory)][string[]]$Path) {
  Add-Type -AssemblyName Microsoft.VisualBasic
  foreach ($p in $Path) { foreach ($i in @(Get-Item -Path $p -Force -ErrorAction Stop)) {
    if ($i.PSIsContainer) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($i.FullName, 'OnlyErrorDialogs', 'SendToRecycleBin') }
    else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($i.FullName, 'OnlyErrorDialogs', 'SendToRecycleBin') }
    "Recycled $($i.FullName)"
  } }
}
Set-Alias Recycle-Item Recycle
function ConvertTo-Pdf([Parameter(Mandatory)][string]$Html, [Parameter(Mandatory)][string]$Pdf) { # Edge is on every Windows PC. Its own profile: the Edge of the user stays out of it
  $edge = "\${env:ProgramFiles(x86)}\\Microsoft\\Edge\\Application\\msedge.exe", "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe" | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $edge) { throw 'Edge is not installed' }
  $page = [IO.File]::ReadAllText((Resolve-Path $Html).Path)
  if (($page -replace '(?s)<(style|script).*?</\\1>|<[^>]+>' -replace '\\s+', ' ').Trim().Length -lt 60 -and $page -notmatch '<(img|svg)') { throw 'There is almost no text on that page. Write the HTML yourself, not with ConvertTo-Html' }
  if ($page -notmatch '<style|stylesheet') { # plain HTML looks like 1995
    $Html = "$env:TEMP\\stick-page.html"
    [IO.File]::WriteAllText($Html, '<meta charset="utf-8"><style>@page{margin:18mm}body{font:11.5pt/1.55 "Segoe UI",sans-serif;color:#1d1b19}h1{font-size:24pt;margin:0 0 10pt}h2{font-size:14pt;margin:16pt 0 4pt;color:#2563eb}li{margin:3pt 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:5pt;text-align:left}</style>' + $page, (New-Object Text.UTF8Encoding $false))
  }
  $to = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Pdf); $was = if (Test-Path $to) { (Get-Item $to).LastWriteTime; Copy-Item $to ($to -replace '\\.pdf$', ' (old).pdf') -Force }
  $a = '--headless', '--disable-gpu', '--no-first-run', "--user-data-dir=\`"$env:TEMP\\stick-pdf\`"", '--no-pdf-header-footer', "--print-to-pdf=\`"$to\`"", "\`"$(([Uri](Resolve-Path $Html).Path).AbsoluteUri)\`""
  Start-Process $edge $a -Wait -WindowStyle Hidden
  if (-not (Test-Path $to) -or (Get-Item $to).LastWriteTime -eq $was) { throw 'No PDF came out' }
  $keep = "$env:TEMP\\stick-pdf-text"; [void](New-Item -ItemType Directory -Force $keep) # a PDF cannot be read back, for "make it shorter"
  [IO.File]::WriteAllText("$keep\\$([IO.Path]::GetFileNameWithoutExtension($to)).html", $page, (New-Object Text.UTF8Encoding $false))
  "Made $to"
}
function Edit-File([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][string]$Old, [Parameter(Mandatory)][AllowEmptyString()][string]$New) { # Leaves the rest of the file alone, and no BOM: some programs choke on it
  $p = (Resolve-Path $Path).Path; $t = [IO.File]::ReadAllText($p); $enc = New-Object Text.UTF8Encoding $false; if ($t.Contains([char]0xFFFD)) { $enc = [Text.Encoding]::Default; $t = [IO.File]::ReadAllText($p, $enc) }; $crlf = $t.Contains("\`r\`n")
  $t = $t -replace "\`r\`n", "\`n"; $o = $Old -replace "\`r\`n", "\`n"; $n = $New -replace "\`r\`n", "\`n"; $i = $t.IndexOf($o)
  if ($i -lt 0) { throw 'That old text is not in the file. Read it again.' }
  if ($t.IndexOf($o, $i + 1) -ge 0) { throw 'That old text is in the file more than once. Give more of it.' }
  $t = $t.Substring(0, $i) + $n + $t.Substring($i + $o.Length); if ($crlf) { $t = $t -replace "\`n", "\`r\`n" }
  [IO.File]::WriteAllText($p, $t, $enc); "Edited $p"
}
function Read-Table([Parameter(Mandatory)][string]$Path) { # A CSV as it is meant: any separator, 1.234,50 as a number, and he is told what is odd in it
  $p = (Resolve-Path $Path).Path; $raw = [IO.File]::ReadAllText($p); if ($raw.Contains([char]0xFFFD)) { $raw = [IO.File]::ReadAllText($p, [Text.Encoding]::Default) }
  $first = ($raw -split "\`r?\`n")[0]; $sep = ';', "\`t", ',', '|' | Sort-Object { -($first.Split($_).Count) } | Select-Object -First 1
  $rows = @($raw | ConvertFrom-Csv -Delimiter $sep | Where-Object { @($_.PSObject.Properties.Value | Where-Object { "$_".Trim() }).Count })
  if (-not $rows.Count) { throw 'No rows in that file' }
  $sums = @($rows | Where-Object { $x = @($_.PSObject.Properties.Value | ForEach-Object { "$_".Trim() }); ($x -match '^((grand|sub)[ -]?)?total( amount)?:?$|^(sum|summe|gesamt|gesamtsumme|kul|kul jod):?$') -and (($x -contains '') -or $_ -eq $rows[-1]) }) # the total of the file itself: added up again it doubles everything
  if ($sums.Count -and $sums.Count -lt $rows.Count) { $rows = @($rows | Where-Object { $sums -notcontains $_ }) } else { $sums = @() }
  $notes = @("NOTE: $($rows.Count) rows. Columns: $(@($rows[0].PSObject.Properties.Name) -join ' | ')")
  foreach ($c in @($rows[0].PSObject.Properties.Name)) {
    $v = @($rows | ForEach-Object { "$($_.$c)".Trim() }); $full = @($v | Where-Object { $_ })
    $cur = '(?:(?:rs|inr|eur|usd|gbp|chf)\\b\\.?|[\\u20ac$\\u00a3\\u20b9])'
    $num = @($full | Where-Object { $_ -match "^\\(?[-+]?\${cur}?\\s?[-+]?\\d[\\d.,\\u00a0 ']*\\s?(?:/-|\${cur})?\\)?$" -and $_ -notmatch '^\\d{1,2}\\.\\d{1,2}\\.\\d{2,4}$' }) # 28.12.2026 is a day
    $zero = @($full | Where-Object { $_ -match '^0\\d' }).Count # 0171... is a phone number or a code
    if ($full.Count -and $num.Count -ge 0.6 * $full.Count -and -not $zero) {
      $comma = @($num | Where-Object { $_ -match ',\\d{1,2}\\D*$' -or $_ -match '\\.\\d{3},' }).Count -gt 0
      $dots = @($num | Where-Object { $_ -match '\\.' }) # 1.250 in a German file is 1250, and nothing but the ; says so
      if (-not $comma -and $dots.Count -and ($sep -eq ';' -or @($dots -match '\\.\\d{3}\\.').Count) -and -not @($dots -notmatch '^\\D*[1-9]\\d{0,2}(\\.\\d{3})+\\D*$').Count) { $comma = $true; $notes += "NOTE: '$($dots[0])' in '$c' is read as $($dots[0] -replace '\\D', ''), the dot is for thousands" }
      $kinds = @($num | ForEach-Object { [regex]::Match($_.ToLower(), $cur).Value.Trim('.') } | Where-Object { $_ } | ForEach-Object { $_ -replace 'inr|\\u20b9', 'rs' -replace 'eur', [string][char]0x20ac -replace 'usd', '$' -replace 'gbp', [string][char]0xa3 } | Sort-Object -Unique)
      if ($kinds.Count -gt 1) { $notes += "NOTE: more than one currency in '$c': $($kinds -join ', '). Do not add them up together" }
      $is = @{}; foreach ($x in $num) { $is[$x] = $true } # -contains took a minute for a year of sales
      for ($i = 0; $i -lt $rows.Count; $i++) {
        $t = ($v[$i] -replace "\${cur}|/-", '' -replace '^\\((.*)\\)$', '-$1') -replace '[^\\d.,-]', ''
        $t = if ($(if ($t.Contains(',') -and $t.Contains('.')) { $t.LastIndexOf(',') -gt $t.LastIndexOf('.') } else { $comma })) { $t.Replace('.', '').Replace(',', '.') } else { $t.Replace(',', '') }
        $d = 0.0; if ($is[$v[$i]] -and [double]::TryParse($t, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$d)) { $rows[$i].$c = $d }
        else { $rows[$i].$c = $null; $notes += "NOTE: row $($i + 2) has $(if ($v[$i]) { "'$($v[$i])', not a number," } else { 'nothing' }) in '$c': $(@($rows[$i].PSObject.Properties.Value | Select-Object -First 3) -join ' | ')" }
      }
    }
  }
  foreach ($r in $sums) { $notes += "NOTE: a total of the file itself is left out here: $(@($r.PSObject.Properties.Value) -join ' | ')" }
  $k = @($rows[0].PSObject.Properties.Name)[0]
  $all = [ordered]@{}; $ids = @{}; $text = @(foreach ($r in $rows) { ($r.PSObject.Properties.Value | ForEach-Object { "$_" }) -join '|' }) # Group-Object takes a minute for a year of sales
  for ($i = 0; $i -lt $rows.Count; $i++) { $all[$text[$i]] = 1 + $all[$text[$i]]; $ids["$($rows[$i].$k)"] = $true }
  $twice = @($all.Keys | Where-Object { $all[$_] -gt 1 })
  $own = $ids.Count -gt 0.7 * $rows.Count # the first column is a number of its own, like an invoice number: then the same row twice is a mistake
  foreach ($g in $twice) { $notes += "NOTE: this row is in there $($all[$g]) times$(if ($own) { ', it counts once here' }): $g" }
  if ($own) {
    $seen = @{}; $rows = @(for ($i = 0; $i -lt $rows.Count; $i++) { if (-not $seen[$text[$i]]) { $seen[$text[$i]] = $true; $rows[$i] } })
    $many = [ordered]@{}; foreach ($r in $rows) { $many["$($r.$k)"] = 1 + $many["$($r.$k)"] }
    foreach ($g in @($many.Keys | Where-Object { $_ -and $many[$_] -gt 1 })) { if (-not @($twice | Where-Object { $_.StartsWith("$g|") }).Count) { $notes += "NOTE: $k $g is in there $($many[$g]) times with different values" } }
  }
  $notes | Select-Object -First 25 | ForEach-Object { [Console]::Out.WriteLine($_) }
  $rows
}
function New-Chart([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][string]$Title, [Parameter(Mandatory)][object[]]$Labels, [Parameter(Mandatory)][object[]]$Values, [ValidateSet('bar','line','pie')][string]$Kind = 'bar', [string]$Unit = '') { # A readable chart, and never an empty one
  Add-Type -AssemblyName System.Windows.Forms.DataVisualization
  $n = @($Values | ForEach-Object { $t = "$_".Trim(); if ($t -match ',\\d{1,2}$') { $t = $t.Replace('.', '').Replace(',', '.') } else { $t = $t.Replace(',', '') }; [double]::Parse($t, [Globalization.CultureInfo]::InvariantCulture) })
  if ($n.Count -ne $Labels.Count) { throw "There are $($Labels.Count) labels and $($n.Count) values" }
  if (-not ($n | Where-Object { $_ -ne 0 })) { throw 'All values are 0: that is the wrong column. Read the first lines of the file' }
  $c = New-Object System.Windows.Forms.DataVisualization.Charting.Chart; $c.Width = 1100; $c.Height = 650; $c.AntiAliasing = 'All'
  $font = { param($s, $b) New-Object Drawing.Font('Segoe UI', $s, [Drawing.FontStyle]$b) }
  $a = New-Object System.Windows.Forms.DataVisualization.Charting.ChartArea; $c.ChartAreas.Add($a)
  $h = $c.Titles.Add($Title); $h.Font = & $font 18 'Bold'
  $a.AxisX.MajorGrid.Enabled = $false; $a.AxisX.Interval = [Math]::Max(1, [Math]::Ceiling($n.Count / 16)); $a.AxisY.MajorGrid.LineColor = 'Gainsboro'; $a.AxisY.LineColor = 'Transparent'; $a.AxisX.LineColor = 'Gray'
  $a.AxisX.LabelStyle.Font = & $font 11 'Regular'; $a.AxisY.LabelStyle.Font = & $font 11 'Regular'; $a.AxisY.Title = $Unit; $a.AxisY.TitleFont = & $font 12 'Regular'
  $s = $c.Series.Add('s'); $s.ChartType = @{ bar = 'Column'; line = 'Line'; pie = 'Pie' }[$Kind]; $s.Color = '#2563EB'; $s.BorderWidth = 4; $s.Font = & $font 11 'Regular'
  if ($Kind -eq 'line') { $s.MarkerStyle = 'Circle'; $s.MarkerSize = 9 }
  if ($Kind -eq 'pie') { $s.Color = [Drawing.Color]::Empty; $s.Label = '#VALX: #VALY' } elseif ($n.Count -le 16) { $s.IsValueShownAsLabel = $true }
  for ($i = 0; $i -lt $n.Count; $i++) { [void]$s.Points.AddXY("$($Labels[$i])", $n[$i]) }
  $to = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path); $c.SaveImage($to, 'Png'); $c.Dispose()
  "Made $to with: $((0..($n.Count - 1) | Select-Object -First 12 | ForEach-Object { "$($Labels[$_])=$($n[$_])" }) -join ', ')"
}
function Find-File([Parameter(Mandatory)][string]$Name) {
  $Name = $Name.Trim('*'); $hits = @()
  try { # Windows keeps an index of the user's folders: under a second
    $c = New-Object -ComObject ADODB.Connection
    $c.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
    $r = $c.Execute("SELECT TOP 20 System.ItemPathDisplay FROM SystemIndex WHERE System.FileName LIKE '%$($Name -replace "'", "''")%'")
    $hits = @(while (-not $r.EOF) { $r.Fields.Item(0).Value; $r.MoveNext() }); $c.Close()
  } catch {}
  if ($hits) { return $hits }
  $t = [Diagnostics.Stopwatch]::StartNew(); $q = New-Object System.Collections.Queue; $q.Enqueue($HOME)
  while ($q.Count -and $hits.Count -lt 20 -and $t.Elapsed.TotalSeconds -lt 40) {
    $p = $q.Dequeue()
    try {
      foreach ($d in [IO.Directory]::GetDirectories($p)) { if ($d -notmatch '\\\\(AppData|node_modules|\\.[^\\\\]+|venv)$') { $q.Enqueue($d) } }
      $hits += @([IO.Directory]::GetFiles($p) | Where-Object { [IO.Path]::GetFileName($_) -like "*$Name*" })
    } catch {}
  }
  if ($hits) { $hits } else { "Nothing named like that$(if ($q.Count) { ' so far, stopped after 40 seconds' })." }
}
`;

let that = '';
/** His last answer, for commands as $env:STICK_THAT: typed again by the AI it got broken quotes. */
export const setThat = (text = '') => void (that = text.replace(/\0/g, '').slice(0, 20_000));

const clip = (s: string) => (s.length > KEEP ? `${s.slice(0, KEEP / 2)}\n... (${s.length - KEEP} characters cut) ...\n${s.slice(-KEEP / 2)}` : s);

export async function runCommand(command: string, signal: AbortSignal): Promise<{ code: number; out: string }> {
  signal.throwIfAborted();
  return new Promise((res, rej) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', 'Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())))'], { cwd: homedir(), env: { ...cleanEnv(), STICK_THAT: that }, windowsHide: true });
    let out = '';
    let late = false;
    const add = (d: string) => (out = (out + d).slice(-200_000));
    // The command may have started others: end the whole tree, not only PowerShell.
    const kill = () => void spawn('taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }).on('error', () => p.kill());
    const timer = setTimeout(() => ((late = true), kill()), TIMEOUT);
    signal.addEventListener('abort', kill, { once: true });
    p.stdout.setEncoding('utf8').on('data', add); // a letter cut in two between pieces is put together again
    p.stderr.setEncoding('utf8').on('data', add);
    p.stdin.on('error', () => undefined);
    p.on('error', rej);
    // A server it started keeps the line open for ever. PowerShell itself is done, so stop listening.
    p.on('exit', () => setTimeout(() => (p.stdout.destroy(), p.stderr.destroy()), 1000));
    p.on('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', kill);
      if (signal.aborted) return rej(signal.reason);
      res({ code: code ?? 1, out: clip(out.trim()) + (late ? '\n(stopped after two minutes)' : '') });
    });
    p.stdin.end(`${Buffer.from(`${HEAD}\ntry {\n${/\b(import|convertfrom)-csv\b/i.test(command) ? 'Set-StrictMode -Version 3 # a column that is not there is an error, not 0\n' : ''}${command}\nif (-not $?) { exit 1 }\n} catch { $_ | Out-String; exit 1 }`, 'utf8').toString('base64')}\n`);
  });
}

export const shellTools: Record<string, Tool<any>> = {
  'shell.run': {
    async prepare(a: { command: string }) {
      return { action: 'Run a command', source: a.command, dest: 'This PC, as you (not administrator)', size: '-', fingerprint: async () => a.command };
    },
    async run(a: { command: string }, ctx) {
      const v = judgeCommand(a.command, true);
      if (v.mode === 'refuse') throw new ToolError(v.reason, 'refuse'); // checked again here: this is the last stop
      rt.status(`Run: ${a.command.slice(0, 120)}`);
      try {
        const r = await runCommand(a.command, ctx.signal);
        const body = r.out || '(no output)';
        const say = await answer(`${ctx.userText}\n(The command "${a.command.slice(0, 300)}" ended with code ${r.code}, 0 means it worked. Say what came out of it.)`, body, ctx.signal);
        return { say, card: { title: a.command.slice(0, 80), body: `${a.command}\n\n${body}` }, failed: r.code !== 0 };
      } catch (e) {
        if (ctx.signal.aborted) throw new BrainError('cancelled');
        throw e;
      }
    },
  },
};
