' Silent launcher for Surveyor Forge Studio (no flashing console window).
' Supports optional protocol URL argument such as "surveyor-forge://start?no-open".
Option Explicit

Dim shell, fso, repoDir, binPath, cmd, arg
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

repoDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = repoDir
binPath = fso.BuildPath(repoDir, "packages\cli\dist\src\bin.js")

If Not fso.FileExists(binPath) Then
  shell.Run "cmd /c npm run build", 0, True
End If

If WScript.Arguments.Count > 0 Then
  arg = WScript.Arguments(0)
  cmd = "node """ & binPath & """ """ & arg & """"
Else
  cmd = "node """ & binPath & """ studio"
End If

shell.Run cmd, 0, False
