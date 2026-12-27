// Fixed local entry point. The build policy lives alongside the source code.
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

class ProjectLauncher {
    [STAThread]
    static int Main(string[] args) {
        var english = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName != "zh";
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var python = Path.Combine(root, @".local\launcher\python\pythonw.exe");
        var script = Path.Combine(root, @"tools\project_launcher.py");
        try {
            if (!File.Exists(python) || !File.Exists(script))
                throw new FileNotFoundException(english ? "Run from the project directory and check tools and .local." : "请在完整项目目录中运行，检查 tools 和 .local 下的启动环境。");
            var flags = Array.IndexOf(args, "--offline") >= 0 ? " --offline" : "";
            var info = new ProcessStartInfo(python, "-I -B \"" + script + "\"" + flags);
            info.UseShellExecute = false;
            info.WorkingDirectory = root;
            using (var child = Process.Start(info)) {
                child.WaitForExit();
                if (child.ExitCode == 0 || child.ExitCode == 2) return child.ExitCode;
                throw new Exception(english ? "The build did not finish. Check the startup script and build log." : "启动脚本未能完成。请检查 tools 下的启动脚本和构建日志。");
            }
        } catch (Exception ex) {
            MessageBox.Show(ex.Message, "Worthline", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
