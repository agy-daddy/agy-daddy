param(
  [int]$ParentPid = 0
)

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms

Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class AgyOverlayWin32 {
  public const int GWL_EXSTYLE = -20;
  public const int WS_EX_TOOLWINDOW = 0x00000080;
  public const int WS_EX_NOACTIVATE = 0x08000000;
  public const int WM_NCHITTEST = 0x0084;
  public const int HTTRANSPARENT = -1;

  [DllImport("user32.dll", SetLastError = true)]
  public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
}
"@

function Emit-Event($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 6
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

$workArea = [System.Windows.SystemParameters]::WorkArea
$windows = @{}
$stdinQueue = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()
$eofReached = $false

$readerThread = [System.Threading.Thread]::new({
  try {
    while ($true) {
      $line = [Console]::In.ReadLine()
      if ($null -eq $line) {
        $script:eofReached = $true
        break
      }
      if ($line.Trim().Length -gt 0) {
        $stdinQueue.Enqueue($line)
      }
    }
  } catch {
    $script:eofReached = $true
  }
})
$readerThread.IsBackground = $true
$readerThread.Start()

function New-OverlayWindow($windowId, $bounds, $visible) {
  $win = New-Object System.Windows.Window
  $win.WindowStyle = [System.Windows.WindowStyle]::None
  $win.AllowsTransparency = $true
  $win.Background = [System.Windows.Media.Brushes]::Transparent
  $win.Topmost = $true
  $win.ShowInTaskbar = $false
  $win.ShowActivated = $false
  $win.ResizeMode = [System.Windows.ResizeMode]::NoResize
  $win.Width = if ($bounds.width) { [double]$bounds.width } else { 220 }
  $win.Height = if ($bounds.height) { [double]$bounds.height } else { 200 }
  $win.Left = if ($null -ne $bounds.x) { [double]$bounds.x } else { $workArea.Right - $win.Width - 24 }
  $win.Top = if ($null -ne $bounds.y) { [double]$bounds.y } else { $workArea.Bottom - $win.Height - 24 }

  $canvas = New-Object System.Windows.Controls.Canvas
  $canvas.Background = [System.Windows.Media.Brushes]::Transparent
  $win.Content = $canvas

  $stateObj = @{
    window = $win
    canvas = $canvas
    scene = $null
    state = $null
    hitRect = [System.Windows.Rect]::new(40, 40, 140, 120)
    bubbleRect = [System.Windows.Rect]::Empty
    dismissRect = [System.Windows.Rect]::Empty
    prevRect = [System.Windows.Rect]::Empty
    nextRect = [System.Windows.Rect]::Empty
    roamDir = 1.0
    isHovered = $false
  }

  $win.Add_SourceInitialized({
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($win)
    $hwnd = $helper.Handle
    $ex = [AgyOverlayWin32]::GetWindowLong($hwnd, [AgyOverlayWin32]::GWL_EXSTYLE)
    [void][AgyOverlayWin32]::SetWindowLong($hwnd, [AgyOverlayWin32]::GWL_EXSTYLE, ($ex -bor [AgyOverlayWin32]::WS_EX_TOOLWINDOW -bor [AgyOverlayWin32]::WS_EX_NOACTIVATE))
    $source = [System.Windows.Interop.HwndSource]::FromHwnd($hwnd)
    $source.AddHook({
      param($hwnd, $msg, $wParam, $lParam, [ref]$handled)
      if ($msg -eq [AgyOverlayWin32]::WM_NCHITTEST) {
        $ptScreen = [System.Windows.Forms.Control]::MousePosition
        $ptClient = $win.PointFromScreen([System.Windows.Point]::new($ptScreen.X, $ptScreen.Y))
        $inPet = $stateObj.hitRect.Contains($ptClient)
        $inBubble = (-not $stateObj.bubbleRect.IsEmpty) -and $stateObj.bubbleRect.Contains($ptClient)
        if (-not $inPet -and -not $inBubble) {
          $handled = $true
          return [IntPtr][AgyOverlayWin32]::HTTRANSPARENT
        }
      }
      return [IntPtr]::Zero
    })
  })

  $win.Add_MouseLeftButtonDown({
    param($s, $e)
    $pt = $e.GetPosition($canvas)
    if ($stateObj.state -and $stateObj.state.bubble) {
      $bid = [string]$stateObj.state.bubble.id
      if ((-not $stateObj.dismissRect.IsEmpty) -and $stateObj.dismissRect.Contains($pt)) {
        Emit-Event @{ type = "interaction"; windowId = $windowId; eventType = "bubble-dismiss"; bubbleId = $bid }
        return
      }
      if ((-not $stateObj.prevRect.IsEmpty) -and $stateObj.prevRect.Contains($pt)) {
        Emit-Event @{ type = "interaction"; windowId = $windowId; eventType = "bubble-prev"; bubbleId = $bid }
        return
      }
      if ((-not $stateObj.nextRect.IsEmpty) -and $stateObj.nextRect.Contains($pt)) {
        Emit-Event @{ type = "interaction"; windowId = $windowId; eventType = "bubble-next"; bubbleId = $bid }
        return
      }
      if ((-not $stateObj.bubbleRect.IsEmpty) -and $stateObj.bubbleRect.Contains($pt)) {
        Emit-Event @{ type = "interaction"; windowId = $windowId; eventType = "bubble-click"; bubbleId = $bid }
        return
      }
    }
    $startLeft = [double]$win.Left
    $startTop = [double]$win.Top
    $clickCount = $e.ClickCount
    try {
      $win.DragMove()
      $moved = ([Math]::Abs([double]$win.Left - $startLeft) -gt 3.0) -or ([Math]::Abs([double]$win.Top - $startTop) -gt 3.0)
      if ($moved) {
        Emit-Event @{
          type = "interaction"
          windowId = $windowId
          eventType = "position-changed"
          bounds = @{ x = [int]$win.Left; y = [int]$win.Top; width = [int]$win.Width; height = [int]$win.Height }
        }
      } elseif ($clickCount -ge 2) {
        Emit-Event @{ type = "interaction"; windowId = $windowId; eventType = "pet-double-click" }
      } else {
        Emit-Event @{ type = "interaction"; windowId = $windowId; eventType = "pet-click" }
      }
    } catch {}
  })

  if ($visible) { $win.Show() }
  return $stateObj
}

function Render-OverlayEntry($entry) {
  $canvas = $entry.canvas
  $canvas.Children.Clear()
  $scene = $entry.scene
  if ($null -eq $scene) { return }

  $vbW = [Math]::Max(1.0, [double]$scene.viewBox.width)
  $vbH = [Math]::Max(1.0, [double]$scene.viewBox.height)
  $hasBubble = ($null -ne $entry.state) -and ($null -ne $entry.state.bubble)
  $bTotal = 1
  if ($hasBubble -and $null -ne $entry.state.bubble.total) {
    $bTotal = [Math]::Max(1, [int]$entry.state.bubble.total)
  }
  $hasPager = $hasBubble -and ($bTotal -gt 1)
  $cardH = if ($hasPager) { 90.0 } else { 72.0 }
  $bubbleH = if ($hasBubble) { $cardH + 8.0 } else { 0.0 }
  $footerObj = if ($null -ne $entry.state) { $entry.state.footer } else { $null }
  $hasFooter = ($null -ne $footerObj) -and (-not [string]::IsNullOrWhiteSpace([string]$footerObj.primary))
  $hasFooterSec = $hasFooter -and (-not [string]::IsNullOrWhiteSpace([string]$footerObj.secondary))
  $footerCardH = if ($hasFooterSec) { 38.0 } else { 22.0 }
  $footerH = if ($hasFooter) { $footerCardH + 10.0 } else { 0.0 }
  $availW = [double]$entry.window.Width
  $availH = [Math]::Max(48.0, [double]$entry.window.Height - $bubbleH - $footerH)
  $scale = [Math]::Min($availW / $vbW, $availH / $vbH)
  $ox = ($availW - ($vbW * $scale)) / 2.0
  $oy = $bubbleH + ($availH - ($vbH * $scale)) / 2.0
  $entry.hitRect = [System.Windows.Rect]::new(
    $ox + ([double]$scene.hitBox.x * $scale),
    $oy + ([double]$scene.hitBox.y * $scale),
    [double]$scene.hitBox.width * $scale,
    [double]$scene.hitBox.height * $scale
  )

  $group = New-Object System.Windows.Controls.Canvas
  $tg = New-Object System.Windows.Media.TransformGroup
  $tg.Children.Add((New-Object System.Windows.Media.ScaleTransform($scale, $scale)))
  $tg.Children.Add((New-Object System.Windows.Media.TranslateTransform($ox, $oy)))
  $group.RenderTransform = $tg

  foreach ($layer in $scene.layers) {
    if ($layer.kind -eq "path" -and $layer.d) {
      $p = New-Object System.Windows.Shapes.Path
      $p.Data = [System.Windows.Media.StreamGeometry]::Parse([string]$layer.d)
      if ($layer.fill -and $layer.fill -ne "none") {
        $p.Fill = [System.Windows.Media.BrushConverter]::new().ConvertFromString([string]$layer.fill)
      }
      if ($layer.stroke -and $layer.stroke -ne "none") {
        $p.Stroke = [System.Windows.Media.BrushConverter]::new().ConvertFromString([string]$layer.stroke)
        $p.StrokeThickness = if ($layer.strokeWidth) { [double]$layer.strokeWidth } else { 1.5 }
      }
      [void]$group.Children.Add($p)
    } elseif ($layer.kind -eq "circle") {
      $el = New-Object System.Windows.Shapes.Ellipse
      $r = [double]$layer.r
      $el.Width = $r * 2
      $el.Height = $r * 2
      [System.Windows.Controls.Canvas]::SetLeft($el, [double]$layer.cx - $r)
      [System.Windows.Controls.Canvas]::SetTop($el, [double]$layer.cy - $r)
      if ($layer.fill -and $layer.fill -ne "none") {
        $el.Fill = [System.Windows.Media.BrushConverter]::new().ConvertFromString([string]$layer.fill)
      }
      [void]$group.Children.Add($el)
    }
  }
  [void]$canvas.Children.Add($group)

  if ($hasBubble) {
    $b = $entry.state.bubble
    $bIdx = 0
    if ($null -ne $b.index) {
      $bIdx = [Math]::Min([Math]::Max(0, [int]$b.index), $bTotal - 1)
    }
    $isImportant = [bool]($b.important -or ($b.kind -eq "approval"))
    $bx = 6.0
    $by = 4.0
    $bw = [Math]::Max(120.0, $availW - 12.0)

    $bBorder = New-Object System.Windows.Controls.Border
    $bBorder.Width = $bw
    $bBorder.Height = $cardH
    $bBorder.CornerRadius = [System.Windows.CornerRadius]::new(10)
    $bBorder.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(240, 20, 22, 32))
    if ($isImportant) {
      $bBorder.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(230, 234, 179, 8))
      $bBorder.BorderThickness = [System.Windows.Thickness]::new(3, 1, 1, 1)
    } elseif ($b.kind -eq "error") {
      $bBorder.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(230, 239, 68, 68))
      $bBorder.BorderThickness = [System.Windows.Thickness]::new(1)
    } else {
      $bBorder.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(180, 167, 139, 250))
      $bBorder.BorderThickness = [System.Windows.Thickness]::new(1)
    }

    $bCanvas = New-Object System.Windows.Controls.Canvas
    $bCanvas.Width = $bw
    $bCanvas.Height = $cardH

    $tagX = 10.0
    if ($isImportant) {
      $impPill = New-Object System.Windows.Controls.Border
      $impPill.Width = 30.0
      $impPill.Height = 15.0
      $impPill.CornerRadius = [System.Windows.CornerRadius]::new(7.5)
      $impPill.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(255, 239, 68, 68))
      $impTb = New-Object System.Windows.Controls.TextBlock
      $impTb.Text = "重要"
      $impTb.Foreground = [System.Windows.Media.Brushes]::White
      $impTb.FontSize = 9
      $impTb.FontWeight = [System.Windows.FontWeights]::Bold
      $impTb.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
      $impTb.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
      $impPill.Child = $impTb
      [System.Windows.Controls.Canvas]::SetLeft($impPill, $tagX)
      [System.Windows.Controls.Canvas]::SetTop($impPill, 5)
      [void]$bCanvas.Children.Add($impPill)
      $tagX += 34.0
    }

    if ($b.badge) {
      $badgePill = New-Object System.Windows.Controls.Border
      $badgePill.Height = 15.0
      $badgePill.MaxWidth = [Math]::Max(24.0, $bw - $tagX - 46.0)
      $badgePill.CornerRadius = [System.Windows.CornerRadius]::new(7.5)
      $badgePill.Padding = [System.Windows.Thickness]::new(5, 0, 5, 0)
      if ($b.kind -eq "approval") {
        $badgePill.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(50, 234, 179, 8))
        $badgeFg = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(255, 250, 204, 21))
      } elseif ($b.kind -eq "error") {
        $badgePill.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(50, 239, 68, 68))
        $badgeFg = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(255, 248, 113, 113))
      } else {
        $badgePill.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(50, 167, 139, 250))
        $badgeFg = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(255, 196, 181, 253))
      }
      $badgeTb = New-Object System.Windows.Controls.TextBlock
      $badgeTb.Text = [string]$b.badge
      $badgeTb.Foreground = $badgeFg
      $badgeTb.FontSize = 9
      $badgeTb.FontWeight = [System.Windows.FontWeights]::SemiBold
      $badgeTb.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
      $badgeTb.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
      $badgePill.Child = $badgeTb
      [System.Windows.Controls.Canvas]::SetLeft($badgePill, $tagX)
      [System.Windows.Controls.Canvas]::SetTop($badgePill, 5)
      [void]$bCanvas.Children.Add($badgePill)
    }

    if ($b.dismissible -ne $false) {
      $dX = $bw - 42.0
      $dY = 5.0
      $dW = 34.0
      $dH = 16.0
      $dBtn = New-Object System.Windows.Controls.Border
      $dBtn.Width = $dW
      $dBtn.Height = $dH
      $dBtn.CornerRadius = [System.Windows.CornerRadius]::new(4)
      $dBtn.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(24, 255, 255, 255))
      $dBtn.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(55, 255, 255, 255))
      $dBtn.BorderThickness = [System.Windows.Thickness]::new(0.8)
      $dTb = New-Object System.Windows.Controls.TextBlock
      $dTb.Text = "忽略"
      $dTb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(220, 228, 228, 231))
      $dTb.FontSize = 9
      $dTb.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
      $dTb.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
      $dBtn.Child = $dTb
      [System.Windows.Controls.Canvas]::SetLeft($dBtn, $dX)
      [System.Windows.Controls.Canvas]::SetTop($dBtn, $dY)
      [void]$bCanvas.Children.Add($dBtn)
      $entry.dismissRect = [System.Windows.Rect]::new($bx + $dX - 2, $by + $dY - 2, $dW + 4, $dH + 4)
    } else {
      $entry.dismissRect = [System.Windows.Rect]::Empty
    }

    $titleTb = New-Object System.Windows.Controls.TextBlock
    $titleTb.Text = [string]$b.title
    $titleTb.Foreground = [System.Windows.Media.Brushes]::White
    $titleTb.FontSize = 11
    $titleTb.FontWeight = [System.Windows.FontWeights]::SemiBold
    $titleTb.Width = $bw - 20.0
    $titleTb.TextWrapping = [System.Windows.TextWrapping]::NoWrap
    $titleTb.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
    [System.Windows.Controls.Canvas]::SetLeft($titleTb, 10)
    [System.Windows.Controls.Canvas]::SetTop($titleTb, 23)
    [void]$bCanvas.Children.Add($titleTb)

    if ($b.subtitle) {
      $subTb = New-Object System.Windows.Controls.TextBlock
      $subTb.Text = [string]$b.subtitle
      $subTb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(220, 212, 212, 216))
      $subTb.FontSize = 10
      $subTb.LineHeight = 13
      $subTb.Width = $bw - 20.0
      $subTb.MaxHeight = 26
      $subTb.TextWrapping = [System.Windows.TextWrapping]::Wrap
      $subTb.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
      [System.Windows.Controls.Canvas]::SetLeft($subTb, 10)
      [System.Windows.Controls.Canvas]::SetTop($subTb, 39)
      [void]$bCanvas.Children.Add($subTb)
    }

    if ($hasPager) {
      $pagerY = $cardH - 20.0
      $prevX = $bw - 82.0
      $nextX = $bw - 26.0
      $btnW = 18.0
      $btnH = 15.0

      $prevBtn = New-Object System.Windows.Controls.Border
      $prevBtn.Width = $btnW
      $prevBtn.Height = $btnH
      $prevBtn.CornerRadius = [System.Windows.CornerRadius]::new(3.5)
      $prevBtn.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(24, 255, 255, 255))
      $prevBtn.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(48, 255, 255, 255))
      $prevBtn.BorderThickness = [System.Windows.Thickness]::new(0.8)
      $prevTb = New-Object System.Windows.Controls.TextBlock
      $prevTb.Text = [char]0x2039
      $prevTb.Foreground = [System.Windows.Media.Brushes]::White
      $prevTb.FontSize = 11
      $prevTb.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
      $prevTb.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
      $prevBtn.Child = $prevTb
      [System.Windows.Controls.Canvas]::SetLeft($prevBtn, $prevX)
      [System.Windows.Controls.Canvas]::SetTop($prevBtn, $pagerY)
      [void]$bCanvas.Children.Add($prevBtn)

      $countTb = New-Object System.Windows.Controls.TextBlock
      $countTb.Text = "$($bIdx + 1)/$bTotal"
      $countTb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(200, 180, 180, 188))
      $countTb.FontSize = 9.5
      $countTb.Width = 34.0
      $countTb.TextAlignment = [System.Windows.TextAlignment]::Center
      [System.Windows.Controls.Canvas]::SetLeft($countTb, $bw - 62.0)
      [System.Windows.Controls.Canvas]::SetTop($countTb, $pagerY + 1)
      [void]$bCanvas.Children.Add($countTb)

      $nextBtn = New-Object System.Windows.Controls.Border
      $nextBtn.Width = $btnW
      $nextBtn.Height = $btnH
      $nextBtn.CornerRadius = [System.Windows.CornerRadius]::new(3.5)
      $nextBtn.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(24, 255, 255, 255))
      $nextBtn.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(48, 255, 255, 255))
      $nextBtn.BorderThickness = [System.Windows.Thickness]::new(0.8)
      $nextTb = New-Object System.Windows.Controls.TextBlock
      $nextTb.Text = [char]0x203A
      $nextTb.Foreground = [System.Windows.Brushes]::White
      $nextTb.FontSize = 11
      $nextTb.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
      $nextTb.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
      $nextBtn.Child = $nextTb
      [System.Windows.Controls.Canvas]::SetLeft($nextBtn, $nextX)
      [System.Windows.Controls.Canvas]::SetTop($nextBtn, $pagerY)
      [void]$bCanvas.Children.Add($nextBtn)

      $entry.prevRect = [System.Windows.Rect]::new($bx + $prevX - 2, $by + $pagerY - 2, $btnW + 4, $btnH + 4)
      $entry.nextRect = [System.Windows.Rect]::new($bx + $nextX - 2, $by + $pagerY - 2, $btnW + 4, $btnH + 4)
    } else {
      $entry.prevRect = [System.Windows.Rect]::Empty
      $entry.nextRect = [System.Windows.Rect]::Empty
    }

    $bBorder.Child = $bCanvas
    [System.Windows.Controls.Canvas]::SetLeft($bBorder, $bx)
    [System.Windows.Controls.Canvas]::SetTop($bBorder, $by)
    [void]$canvas.Children.Add($bBorder)
    $entry.bubbleRect = [System.Windows.Rect]::new($bx, $by, $bw, $cardH)
  } else {
    $entry.bubbleRect = [System.Windows.Rect]::Empty
    $entry.dismissRect = [System.Windows.Rect]::Empty
    $entry.prevRect = [System.Windows.Rect]::Empty
    $entry.nextRect = [System.Windows.Rect]::Empty
  }

  if ($hasFooter) {
    $maxFw = [Math]::Max(132.0, $availW - 16.0)
    $fy = [Math]::Max(0.0, [double]$entry.window.Height - $footerCardH - 6.0)
    $isActive = ([string]$footerObj.tone) -eq "active"

    $fBorder = New-Object System.Windows.Controls.Border
    $fBorder.MinWidth = [Math]::Min($maxFw, 132.0)
    $fBorder.MaxWidth = $maxFw
    $fBorder.Height = $footerCardH
    $fBorder.CornerRadius = [System.Windows.CornerRadius]::new(11)
    $fBorder.Padding = [System.Windows.Thickness]::new(10, 4, 10, 4)

    $grad = New-Object System.Windows.Media.LinearGradientBrush
    $grad.StartPoint = [System.Windows.Point]::new(0.5, 0)
    $grad.EndPoint = [System.Windows.Point]::new(0.5, 1)
    [void]$grad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(234, 34, 38, 56), 0)))
    [void]$grad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(240, 20, 22, 34), 1)))
    $fBorder.Background = $grad
    $fBorder.BorderBrush = if ($isActive) {
      [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(98, 167, 139, 250))
    } else {
      [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(36, 255, 255, 255))
    }
    $fBorder.BorderThickness = [System.Windows.Thickness]::new(1)
    $dropShadow = New-Object System.Windows.Media.Effects.DropShadowEffect
    $dropShadow.Color = [System.Windows.Media.Color]::FromRgb(5, 8, 20)
    $dropShadow.BlurRadius = 8
    $dropShadow.ShadowDepth = 2
    $dropShadow.Opacity = 0.45
    $fBorder.Effect = $dropShadow

    $fStack = New-Object System.Windows.Controls.StackPanel
    $fStack.Orientation = [System.Windows.Controls.Orientation]::Vertical
    $fStack.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $fStack.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center

    $row1 = New-Object System.Windows.Controls.StackPanel
    $row1.Orientation = [System.Windows.Controls.Orientation]::Horizontal
    $row1.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center

    $dot = New-Object System.Windows.Shapes.Ellipse
    $dot.Width = 5.5
    $dot.Height = 5.5
    $dot.Margin = [System.Windows.Thickness]::new(0, 0, 5, 0)
    $dot.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $dot.Fill = if ($isActive) {
      [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(255, 52, 211, 153))
    } else {
      [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(190, 148, 163, 184))
    }
    [void]$row1.Children.Add($dot)

    $pTb = New-Object System.Windows.Controls.TextBlock
    $pTb.Text = [string]$footerObj.primary
    $pTb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(250, 245, 247, 252))
    $pTb.FontSize = 10.5
    $pTb.FontWeight = [System.Windows.FontWeights]::SemiBold
    $pTb.MaxWidth = [Math]::Max(40.0, $maxFw - 30.0)
    $pTb.TextWrapping = [System.Windows.TextWrapping]::NoWrap
    $pTb.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
    [void]$row1.Children.Add($pTb)
    [void]$fStack.Children.Add($row1)

    if ($hasFooterSec) {
      $secText = [string]$footerObj.secondary
      $secParts = $secText -split " · ", 2
      $mutedBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(235, 184, 191, 209))
      $activeSessionBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(245, 110, 231, 183))
      $activeTpsBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(255, 196, 181, 253))

      if ($secParts.Length -eq 2) {
        $row2 = New-Object System.Windows.Controls.StackPanel
        $row2.Orientation = [System.Windows.Controls.Orientation]::Horizontal
        $row2.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
        $row2.Margin = [System.Windows.Thickness]::new(0, 2, 0, 0)

        $sLeft = New-Object System.Windows.Controls.TextBlock
        $sLeft.Text = $secParts[0]
        $sLeft.Foreground = if ($isActive) { $activeSessionBrush } else { $mutedBrush }
        $sLeft.FontSize = 9.5
        [void]$row2.Children.Add($sLeft)

        $div = New-Object System.Windows.Controls.Border
        $div.Width = 1
        $div.Height = 9
        $div.Margin = [System.Windows.Thickness]::new(6, 0, 6, 0)
        $div.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(42, 255, 255, 255))
        [void]$row2.Children.Add($div)

        $sRight = New-Object System.Windows.Controls.TextBlock
        $sRight.Text = $secParts[1]
        $sRight.Foreground = if ($isActive -and (-not $secParts[1].StartsWith("0 "))) { $activeTpsBrush } else { $mutedBrush }
        $sRight.FontSize = 9.5
        [void]$row2.Children.Add($sRight)
        [void]$fStack.Children.Add($row2)
      } else {
        $sTb = New-Object System.Windows.Controls.TextBlock
        $sTb.Text = $secText
        $sTb.Foreground = if ($isActive) { $activeSessionBrush } else { $mutedBrush }
        $sTb.FontSize = 9.5
        $sTb.TextAlignment = [System.Windows.TextAlignment]::Center
        $sTb.TextWrapping = [System.Windows.TextWrapping]::NoWrap
        $sTb.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
        [void]$fStack.Children.Add($sTb)
      }
    }

    $fBorder.Child = $fStack
    $fBorder.Measure([System.Windows.Size]::new($maxFw, $footerCardH))
    $measuredFw = [Math]::Min($maxFw, [Math]::Max($fBorder.MinWidth, $fBorder.DesiredSize.Width))
    $fx = [Math]::Max(8.0, ($availW - $measuredFw) / 2.0)
    [System.Windows.Controls.Canvas]::SetLeft($fBorder, $fx)
    [System.Windows.Controls.Canvas]::SetTop($fBorder, $fy)
    [void]$canvas.Children.Add($fBorder)
  }
}

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(33)
$tickCount = 0
$timer.Add_Tick({
  $tickCount++
  if ($ParentPid -gt 0 -and ($tickCount % 60 -eq 0)) {
    try { [void][System.Diagnostics.Process]::GetProcessById($ParentPid) } catch {
      $timer.Stop()
      [System.Windows.Application]::Current.Shutdown()
      return
    }
  }
  $line = $null
  while ($stdinQueue.TryDequeue([ref]$line)) {
    try {
      $cmd = $line | ConvertFrom-Json
      if ($cmd.type -eq "quit") {
        $timer.Stop()
        [System.Windows.Application]::Current.Shutdown()
        return
      }
      $wid = [string]$cmd.windowId
      if (-not $wid) { continue }
      if ($cmd.type -eq "remove-window") {
        if ($windows.ContainsKey($wid)) {
          $windows[$wid].window.Close()
          $windows.Remove($wid)
        }
      } elseif ($cmd.type -eq "upsert-window") {
        if (-not $windows.ContainsKey($wid)) {
          $windows[$wid] = New-OverlayWindow $wid $cmd.bounds ($cmd.visible -ne $false)
        } else {
          $e = $windows[$wid]
          if ($cmd.bounds.width) { $e.window.Width = [double]$cmd.bounds.width }
          if ($cmd.bounds.height) { $e.window.Height = [double]$cmd.bounds.height }
          if ($null -ne $cmd.bounds.x) { $e.window.Left = [double]$cmd.bounds.x }
          if ($null -ne $cmd.bounds.y) { $e.window.Top = [double]$cmd.bounds.y }
          if ($cmd.visible -eq $false) { $e.window.Hide() } else { $e.window.Show() }
        }
      } elseif ($cmd.type -eq "set-scene" -and $windows.ContainsKey($wid)) {
        $windows[$wid].scene = $cmd.scene
        Render-OverlayEntry $windows[$wid]
      } elseif ($cmd.type -eq "update-state" -and $windows.ContainsKey($wid)) {
        $windows[$wid].state = $cmd.state
        Render-OverlayEntry $windows[$wid]
      }
    } catch {}
  }
  if ($script:eofReached) {
    $timer.Stop()
    [System.Windows.Application]::Current.Shutdown()
  }
})
$timer.Start()

Emit-Event @{
  type = "ready"
  platform = "win32"
  pid = $PID
  workArea = @{
    x = [int]$workArea.Left
    y = [int]$workArea.Top
    width = [int]$workArea.Width
    height = [int]$workArea.Height
  }
}

$app = New-Object System.Windows.Application
[void]$app.Run()
