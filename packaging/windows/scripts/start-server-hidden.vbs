' Menjalankan run-server.bat secara diam (tanpa jendela CMD hitam) di latar belakang
Option Explicit

Dim fso, shell, scriptDir, batPath

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = scriptDir & "\run-server.bat"

If Not fso.FileExists(batPath) Then
  WScript.Quit 1
End If

' 0 = hidden window, False = do not wait
shell.CurrentDirectory = scriptDir
shell.Run """" & batPath & """", 0, False
