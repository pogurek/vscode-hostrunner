# Runs on the Windows host, started by the HostRunner buttons in .vscode/settings.json.
$mode, $rest = $args

switch ($mode) {
    'where' {
        "Computer: $env:COMPUTERNAME"
        "System: $([Environment]::OSVersion.VersionString)"
        "Folder: $((Get-Location).ProviderPath)"
        foreach ($arg in $rest) { "Argument: [$arg]" }
    }
    'slow' {
        foreach ($i in 1..8) { "Step $i of 8"; Start-Sleep -Seconds 1 }
    }
    'fail' {
        'This line goes to stdout'
        [Console]::Error.WriteLine('This line goes to stderr')
        exit 3
    }
    default { [Console]::Error.WriteLine("Unknown mode: $mode"); exit 2 }
}
