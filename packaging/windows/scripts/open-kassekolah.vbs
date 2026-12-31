' Launcher diam tanpa jendela CMD untuk membuka KasSekolah di browser default
Option Explicit

Dim fso, shell, scriptDir, dataRoot, logFile, url, tries, maxTries

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

Dim appRoot, envFile, serverPort

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
appRoot = fso.GetParentFolderName(scriptDir)
envFile = appRoot & "\app-bundle\.env"
dataRoot = shell.ExpandEnvironmentStrings("%APPDATA%") & "\KasSekolah"
logFile = dataRoot & "\server.log"

Function StripEnvValue(raw)
  Dim s, q, endPos, hashPos
  s = Trim(raw)
  If Len(s) = 0 Then
    StripEnvValue = ""
    Exit Function
  End If

  q = Left(s, 1)
  If (q = """" Or q = "'") And Len(s) >= 2 Then
    endPos = InStr(2, s, q)
    If endPos > 1 Then
      StripEnvValue = Mid(s, 2, endPos - 2)
      Exit Function
    End If
  End If

  hashPos = InStr(s, " #")
  If hashPos > 0 Then s = Left(s, hashPos - 1)
  hashPos = InStr(s, vbTab & "#")
  If hashPos > 0 Then s = Left(s, hashPos - 1)
  If Left(Trim(s), 1) = "#" Then
    StripEnvValue = ""
    Exit Function
  End If

  StripEnvValue = Trim(s)
End Function

Function ReadEnvKey(filePath, keyName)
  Dim ts, line, eq, k, targetKey, bomUtf8
  ReadEnvKey = ""
  If Not fso.FileExists(filePath) Then Exit Function
  targetKey = UCase(Trim(keyName))
  bomUtf8 = Chr(239) & Chr(187) & Chr(191)

  On Error Resume Next
  Set ts = fso.OpenTextFile(filePath, 1, False)
  If Err.Number <> 0 Then
    Err.Clear
    On Error GoTo 0
    Exit Function
  End If
  On Error GoTo 0

  Do While Not ts.AtEndOfStream
    line = Replace(ts.ReadLine(), vbCr, "")
    If Left(line, 3) = bomUtf8 Then line = Mid(line, 4)
    If Left(line, 1) = ChrW(&HFEFF) Then line = Mid(line, 2)
    line = Trim(line)
    If Len(line) > 0 And Left(line, 1) <> "#" And Left(line, 1) <> ";" Then
      If LCase(Left(line, 7)) = "export " Then line = Trim(Mid(line, 8))
      eq = InStr(line, "=")
      If eq > 1 Then
        k = UCase(Trim(Left(line, eq - 1)))
        If k = targetKey Then
          ReadEnvKey = StripEnvValue(Mid(line, eq + 1))
        End If
      End If
    End If
  Loop
  ts.Close
End Function

Function IsValidPort(rawVal)
  Dim i, ch, n
  IsValidPort = False
  If Len(rawVal) = 0 Or Len(rawVal) > 5 Then Exit Function
  For i = 1 To Len(rawVal)
    ch = Mid(rawVal, i, 1)
    If ch < "0" Or ch > "9" Then Exit Function
  Next
  n = CLng(rawVal)
  If n >= 1 And n <= 65535 Then IsValidPort = True
End Function

serverPort = ReadEnvKey(envFile, "PORT")
If Not IsValidPort(serverPort) Then serverPort = ReadEnvKey(envFile, "KS_PORT")
If Not IsValidPort(serverPort) Then serverPort = Trim(shell.ExpandEnvironmentStrings("%PORT%"))
If Not IsValidPort(serverPort) Then serverPort = Trim(shell.ExpandEnvironmentStrings("%KS_PORT%"))
If Not IsValidPort(serverPort) Then serverPort = "3847"

url = "http://127.0.0.1:" & serverPort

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
