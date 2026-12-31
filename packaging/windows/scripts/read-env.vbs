' Helper pembaca nilai tunggal dari file .env untuk skrip launcher Windows (.bat)
Option Explicit

Dim fso, envPath, targetKey, result

If WScript.Arguments.Count < 2 Then
  WScript.Quit 0
End If

envPath = WScript.Arguments(0)
targetKey = UCase(Trim(WScript.Arguments(1)))
result = ""

Set fso = CreateObject("Scripting.FileSystemObject")
If Not fso.FileExists(envPath) Then
  WScript.Quit 0
End If

Function StripValue(raw)
  Dim s, q, endPos, hashPos
  s = Trim(raw)
  If Len(s) = 0 Then
    StripValue = ""
    Exit Function
  End If

  q = Left(s, 1)
  If (q = """" Or q = "'") And Len(s) >= 2 Then
    endPos = InStr(2, s, q)
    If endPos > 1 Then
      StripValue = Mid(s, 2, endPos - 2)
      Exit Function
    End If
  End If

  hashPos = InStr(s, " #")
  If hashPos > 0 Then
    s = Left(s, hashPos - 1)
  End If
  hashPos = InStr(s, vbTab & "#")
  If hashPos > 0 Then
    s = Left(s, hashPos - 1)
  End If
  If Left(Trim(s), 1) = "#" Then
    StripValue = ""
    Exit Function
  End If

  StripValue = Trim(s)
End Function

Dim ts, line, eq, k, v, bomUtf8
bomUtf8 = Chr(239) & Chr(187) & Chr(191)

On Error Resume Next
Set ts = fso.OpenTextFile(envPath, 1, False)
If Err.Number <> 0 Then
  WScript.Quit 0
End If
On Error GoTo 0

Do While Not ts.AtEndOfStream
  line = Replace(ts.ReadLine(), vbCr, "")
  If Left(line, 3) = bomUtf8 Then
    line = Mid(line, 4)
  End If
  If Left(line, 1) = ChrW(&HFEFF) Then
    line = Mid(line, 2)
  End If
  line = Trim(line)
  If Len(line) > 0 And Left(line, 1) <> "#" And Left(line, 1) <> ";" Then
    If LCase(Left(line, 7)) = "export " Then
      line = Trim(Mid(line, 8))
    End If
    eq = InStr(line, "=")
    If eq > 1 Then
      k = UCase(Trim(Left(line, eq - 1)))
      If k = targetKey Then
        v = StripValue(Mid(line, eq + 1))
        result = v
      End If
    End If
  End If
Loop
ts.Close

If Len(result) > 0 Then
  WScript.StdOut.Write result
End If
