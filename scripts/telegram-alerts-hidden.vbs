' Lanza los avisos de Telegram sin abrir ninguna ventana (lo usa el Programador de tareas).
Dim sh, dir
Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(dir)
sh.Run "cmd /c node --import tsx scripts/telegram-alerts.ts", 0, False
