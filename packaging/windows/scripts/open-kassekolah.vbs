' Launcher diam tanpa jendela CMD untuk membuka KasSekolah di browser default
Option Explicit

Dim fso, shell, scriptDir, dataRoot, logFile, url, tries, maxTries

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
dataRoot = shell.ExpandEnvironmentStrings("%APPDATA%") & "\KasSekolah"
logFile = dataRoot & "\server.log"
url = "http://127.0.0.1:3847"

Function IsServerReady()
  Dim rc, http
  IsServerReady = False

  ' Coba curl.exe bawaan Windows 10/11 dulu (tidak terpengaruh proxy IE/WinHTTP)
  On Error Resume Next
  rc = shell.Run("curl.exe -fsS --noproxy ""*"" --max-time 1 " & url & "/api/health", 0, True)
  If Err.Number = 0 And rc = 0 Then
    IsServerReady = True
    Err.Clear
    On Error GoTo 0
    Exit Function
  End If
  Err.Clear

  ' Fallback XMLHTTP jika curl.exe tidak tersedia
  Set http = CreateObject("MSXML2.XMLHTTP")
  http.Open "GET", url & "/api/health?t=" & Timer, False
  http.Send
  If Err.Number = 0 And http.Status = 200 Then
    IsServerReady = True
  End If
  Err.Clear
  On Error GoTo 0
End Function

Sub OpenBrowser()
  shell.Run "cmd.exe /c start """" """ & url & """", 0, False
End Sub

Function ReadLogTail(maxLines)
  Dim ts, content, lines, startIdx, i, outText
  ReadLogTail = "(file server.log belum ada)"
  If Not fso.FileExists(logFile) Then Exit Function
  On Error Resume Next
  Set ts = fso.OpenTextFile(logFile, 1, False)
  If Err.Number <> 0 Then
    Err.Clear
    On Error GoTo 0
    Exit Function
  End If
  content = ts.ReadAll()
  ts.Close
  On Error GoTo 0
  If Len(Trim(content)) = 0 Then
    ReadLogTail = "(server.log masih kosong)"
    Exit Function
  End If
  lines = Split(content, vbLf)
  startIdx = UBound(lines) - maxLines + 1
  If startIdx < 0 Then startIdx = 0
  outText = ""
  For i = startIdx To UBound(lines)
    outText = outText & Replace(lines(i), vbCr, "") & vbCrLf
  Next
  ReadLogTail = Trim(outText)
End Function

If IsServerReady() Then
  OpenBrowser
  WScript.Quit 0
End If

' Jalankan server di latar belakang secara diam
shell.Run "wscript.exe //B """ & scriptDir & "\start-server-hidden.vbs""", 0, False

maxTries = 60 ' 60 x 500ms = 30 detik
For tries = 1 To maxTries
  WScript.Sleep 500
  If IsServerReady() Then
    OpenBrowser
    WScript.Quit 0
  End If
Next

MsgBox "Server lokal KasSekolah gagal aktif dalam 30 detik." & vbCrLf & vbCrLf & _
       "Ringkasan terakhir dari server.log:" & vbCrLf & _
       "----------------------------------------" & vbCrLf & _
       ReadLogTail(10) & vbCrLf & _
       "----------------------------------------" & vbCrLf & _
       "Lokasi log lengkap: " & logFile, _
       16, "KasSekolah — Server Gagal Berjalan"
WScript.Quit 1
