// Run only the loopback page owned by the parent launcher. No ledger access or native JS objects.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class DesktopWindow : Form
{
    readonly WebView2 view = new WebView2();
    readonly Label loading = new Label {
        Text = "正在打开 Worthline…", TextAlign = ContentAlignment.MiddleCenter,
        ForeColor = Color.FromArgb(37, 93, 221), Dock = DockStyle.Fill
    };
    readonly Uri home;
    readonly string profile;
    bool ready, closing, checking;
    bool english = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName != "zh";
    int downloads;
    int result;

    [DllImport("user32.dll")]
    static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    [DllImport("user32.dll")]
    static extern int GetDpiForWindow(IntPtr window);

    [STAThread]
    static int Main(string[] args)
    {
        try {
            if (args.Length == 1 && args[0] == "--check-build") {
                // Exercise both managed assemblies and the native loader. Missing runtime is recoverable.
                GC.KeepAlive(typeof(WebView2));
                try { CoreWebView2Environment.GetAvailableBrowserVersionString(); }
                catch (WebView2RuntimeNotFoundException) { }
                return 0;
            }
            int port;
            if (args.Length != 2 || !int.TryParse(args[0], out port) || port < 1 || port > 65535 ||
                !Path.IsPathRooted(args[1])) return 2;
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch (EntryPointNotFoundException) { }
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var app = new DesktopWindow(port, args[1])) {
                Application.Run(app);
                return app.result;
            }
        } catch (Exception) { return 2; }
    }

    DesktopWindow(int port, string folder)
    {
        home = new Uri("http://127.0.0.1:" + port + "/");
        profile = folder;
        Text = "Worthline";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Size = new Size(Math.Min(area.Width, Math.Max(1080, area.Width * 88 / 100)),
                        Math.Min(area.Height, Math.Max(720, area.Height * 90 / 100)));
        BackColor = Color.FromArgb(246, 248, 252);
        view.DefaultBackgroundColor = BackColor;
        view.Dock = DockStyle.Fill;
        view.AllowExternalDrop = false;
        Controls.Add(view);
        if (english) loading.Text = "Opening Worthline…";
        Controls.Add(loading);
        loading.BringToFront();
    }

    void UpdateMinimumSize()
    {
        // WinForms sizes are physical pixels. Keep the same usable width when changing screens.
        int dpi = 96;
        try { dpi = Math.Max(96, GetDpiForWindow(Handle)); }
        catch (EntryPointNotFoundException) { }
        var area = Screen.FromHandle(Handle).WorkingArea;
        MinimumSize = new Size(Math.Min(area.Width, 480 * dpi / 96),
                               Math.Min(area.Height, 440 * dpi / 96));
    }

    protected override void WndProc(ref Message message)
    {
        base.WndProc(ref message);
        const int WM_DPICHANGED = 0x02E0;
        if (message.Msg == WM_DPICHANGED && IsHandleCreated) UpdateMinimumSize();
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        UpdateMinimumSize();
        // EOF closes this window even if the parent unexpectedly exits.
        new System.Threading.Thread(ReadCommands) { IsBackground = true }.Start();
        try {
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            if (closing) return;
            await view.EnsureCoreWebView2Async(environment);
            if (closing) return;
            var core = view.CoreWebView2;
            var settings = core.Settings;
            settings.AreHostObjectsAllowed = false;
            settings.AreDevToolsEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.UserAgent += " WorthlineDesktop/1";
            core.PermissionRequested += (s, a) => a.State = CoreWebView2PermissionState.Deny;
            core.NavigationStarting += (s, a) => a.Cancel = a.Uri != home.AbsoluteUri;
            core.FrameNavigationStarting += (s, a) => a.Cancel = true;
            core.NewWindowRequested += OpenLink;
            core.DownloadStarting += SaveFile;
            core.WebMessageReceived += (s, a) => {
                if (a.Source != home.AbsoluteUri) return;
                if (a.WebMessageAsJson == "\"language:en\"") { english = true; return; }
                if (a.WebMessageAsJson == "\"language:zh\"") { english = false; return; }
                if (ready || a.WebMessageAsJson != "\"ready\"") return;
                using (var output = Console.OpenStandardOutput()) output.WriteByte(1);
                ready = true;
                loading.Hide();
                view.Focus();
            };
            core.ProcessFailed += (s, a) => {
                if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    a.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                    Post(() => Finish(2));
            };
            core.Navigate(home.AbsoluteUri);
        } catch (Exception) { Finish(2); }
    }

    void Post(Action action)
    {
        try { if (!IsDisposed) BeginInvoke(action); }
        catch (InvalidOperationException) { } // Closing concurrently.
    }

    void ReadCommands()
    {
        try {
            using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII)) {
                while (input.ReadLine() == "show") {
                    Post(() => {
                        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                        BringToFront();
                        Activate();
                    });
                }
            }
        } catch (IOException) { }
        Post(() => Finish(0));
    }

    void Finish(int code)
    {
        if (closing || IsDisposed) return;
        result = code;
        closing = true;
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        // Windows can also send WM_CLOSE without first posting the system menu's close command.
        if (closing || !ready || e.CloseReason == CloseReason.WindowsShutDown) {
            closing = true;
            return;
        }
        e.Cancel = true;
        if (!checking) ConfirmClose();
    }

    async void ConfirmClose()
    {
        checking = true;
        try {
            // WebView2.Dispose does not run the browser's beforeunload prompt.
            string state = null;
            try {
                var check = view.CoreWebView2.ExecuteScriptAsync(
                    "document.documentElement.dataset.saving ? 2 : document.documentElement.dataset.editing ? 1 : 0");
                if (await Task.WhenAny(check, Task.Delay(3000)) == check) state = await check;
            } catch (Exception) { }
            if (closing) return;
            if (downloads > 0 || state == "2") {
                MessageBox.Show(this, english ? "Saving. Wait until it finishes to close this window." : "正在保存，请稍后再关闭窗口。", Text);
                return;
            }
            string prompt = english ?
                (state == "1" ? "Discard unsaved changes and quit?" : "The page is not responding. Quit and risk losing unsaved changes?") :
                state == "1" ? "有未保存的修改，确定放弃并退出吗？" :
                "页面没有响应，可能有未保存的修改。确定退出吗？";
            if (state == "0" || MessageBox.Show(this, prompt, Text, MessageBoxButtons.OKCancel,
                MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.OK)
                Post(() => Finish(0));
        } finally { checking = false; }
    }

    void OpenLink(object sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        args.Handled = true;
        Uri link;
        if (!args.IsUserInitiated || view.CoreWebView2.Source != home.AbsoluteUri ||
            !Uri.TryCreate(args.Uri, UriKind.Absolute, out link) || link.Scheme != Uri.UriSchemeHttps ||
            link.UserInfo.Length != 0 || !link.IsDefaultPort || link.IsLoopback) return;
        // The external links on the Markets page belong in the user's browser.
        Post(() => {
            try { Process.Start(new ProcessStartInfo(link.AbsoluteUri) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception) { MessageBox.Show(this, english ? "Unable to open the default browser." : "无法打开默认浏览器。", Text); }
        });
    }

    void Notify(string uri, string status)
    {
        if (!closing && view.CoreWebView2.Source == home.AbsoluteUri)
            view.CoreWebView2.PostWebMessageAsString(status + "|" + uri);
    }

    async void SaveFile(object sender, CoreWebView2DownloadStartingEventArgs args)
    {
        args.Handled = true;
        var download = args.DownloadOperation;
        var uri = download.Uri;
        if (view.CoreWebView2.Source != home.AbsoluteUri ||
            !uri.StartsWith("blob:" + home.AbsoluteUri, StringComparison.Ordinal)) {
            args.Cancel = true;
            return;
        }
        using (var deferral = args.GetDeferral()) {
            // Open a modal dialog *after* returning from the WebView2 event callback.
            await Task.Yield();
            var error = "failed";
            try {
                var name = Path.GetFileName(args.ResultFilePath);
                var ext = Path.GetExtension(name).ToLowerInvariant();
                if (Array.IndexOf(new[] { ".xlsx", ".csv", ".wlb", ".pdf", ".jpg", ".jpeg", ".png" }, ext) < 0)
                    return;
                using (var dialog = new SaveFileDialog {
                    Title = english ? "Save as" : "另存为", FileName = name, OverwritePrompt = true,
                    DefaultExt = ext.Substring(1), Filter = "Worthline (*" + ext + ")|*" + ext,
                    RestoreDirectory = true
                }) {
                    if (dialog.ShowDialog(this) != DialogResult.OK) {
                        error = "cancelled";
                        return;
                    }
                    if (!String.Equals(Path.GetExtension(dialog.FileName), ext, StringComparison.OrdinalIgnoreCase))
                        return;
                    args.ResultFilePath = dialog.FileName;
                }
                download.StateChanged += DownloadChanged;
                downloads++;
                error = null;
            } catch (Exception) { }
            finally {
                if (error != null) {
                    args.Cancel = true;
                    Notify(uri, error);
                }
            }
        }
    }

    void DownloadChanged(object sender, object args)
    {
        var download = (CoreWebView2DownloadOperation)sender;
        if (download.State == CoreWebView2DownloadState.InProgress) return;
        download.StateChanged -= DownloadChanged;
        downloads--;
        Notify(download.Uri, download.State == CoreWebView2DownloadState.Completed ? "saved" : "failed");
    }
}
