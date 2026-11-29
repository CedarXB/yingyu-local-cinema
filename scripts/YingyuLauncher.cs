using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("映屿 · 本地私人影院")]
[assembly: AssemblyDescription("Yingyu Local Cinema Windows Launcher")]
[assembly: AssemblyProduct("Yingyu Local Cinema")]
[assembly: AssemblyVersion("0.1.1.0")]
[assembly: AssemblyFileVersion("0.1.1.0")]

internal static class YingyuLauncher
{
    private const string AppTitle = "映屿 · 本地私人影院";

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [STAThread]
    private static int Main(string[] args)
    {
        bool headless = false;
        if (args != null)
        {
            foreach (string arg in args)
            {
                if (string.Equals(arg, "--no-browser", StringComparison.OrdinalIgnoreCase))
                {
                    headless = true;
                }
            }
        }

        if (headless)
        {
            try
            {
                Encoding utf8NoBom = new UTF8Encoding(false);
                Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), utf8NoBom) { AutoFlush = true });
                Console.SetError(new StreamWriter(Console.OpenStandardError(), utf8NoBom) { AutoFlush = true });
            }
            catch { }
        }
        else
        {
            try { SetProcessDPIAware(); } catch { }
        }

        string exePath = Assembly.GetExecutingAssembly().Location;
        string rootDir = string.IsNullOrEmpty(exePath)
            ? AppDomain.CurrentDomain.BaseDirectory
            : Path.GetDirectoryName(exePath);

        if (string.IsNullOrEmpty(rootDir) || !Directory.Exists(rootDir))
        {
            ShowError("无法打开应用程序目录。", headless);
            return 1;
        }

        string launchScript = Path.Combine(rootDir, "server", "launch.mjs");
        if (!File.Exists(launchScript))
        {
            ShowError("未找到启动脚本 server\\launch.mjs，请确认在完整的项目或解压目录中运行。", headless);
            return 1;
        }

        string nodePath = ResolveNodeExecutable(rootDir);
        if (string.IsNullOrEmpty(nodePath))
        {
            ShowError("未找到 Node.js。请先安装 Node.js 22 或更高版本，或保留 runtime\\node.exe。", headless);
            return 1;
        }

        string configDir = Path.Combine(rootDir, "config");
        string browserUrlFile = Path.Combine(configDir, "browser.url");
        try
        {
            if (File.Exists(browserUrlFile))
            {
                File.Delete(browserUrlFile);
            }
        }
        catch
        {
            // launch.mjs will overwrite browser.url once the server is ready.
        }

        string outputText;
        string errorText;
        int exitCode;
        try
        {
            exitCode = RunLaunchScript(nodePath, launchScript, rootDir, out outputText, out errorText);
        }
        catch (Exception ex)
        {
            ShowError("启动 Node.js 失败：" + ex.Message, headless);
            return 1;
        }

        if (exitCode != 0)
        {
            string details = BuildFailureMessage(outputText, errorText);
            ShowError("启动失败，未能打开播放器。\n\n" + details + "\n\n详情可查看 config\\server.log。", headless);
            return 1;
        }

        string url = ReadBrowserUrl(browserUrlFile);
        if (string.IsNullOrEmpty(url))
        {
            ShowError("服务已启动，但未能读取到有效访问地址（config\\browser.url）。", headless);
            return 1;
        }

        if (headless)
        {
            Console.WriteLine(url);
            return 0;
        }

        try
        {
            ProcessStartInfo browserInfo = new ProcessStartInfo(url);
            browserInfo.UseShellExecute = true;
            Process.Start(browserInfo);
            return 0;
        }
        catch (Exception ex)
        {
            ShowError("服务已在运行，但无法自动打开浏览器：" + url + "\n\n" + ex.Message, headless);
            return 1;
        }
    }

    private static string ResolveNodeExecutable(string rootDir)
    {
        string bundledNode = Path.Combine(rootDir, "runtime", "node.exe");
        if (File.Exists(bundledNode))
        {
            return bundledNode;
        }

        string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        string[] dirs = pathEnv.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
        foreach (string rawDir in dirs)
        {
            string dir = rawDir.Trim().Trim('"');
            if (string.IsNullOrEmpty(dir))
            {
                continue;
            }

            string candidate = Path.Combine(dir, "node.exe");
            if (File.Exists(candidate))
            {
                return candidate;
            }
        }

        return null;
    }

    private static int RunLaunchScript(
        string nodePath,
        string launchScript,
        string workingDir,
        out string outputText,
        out string errorText)
    {
        StringBuilder stdout = new StringBuilder();
        StringBuilder stderr = new StringBuilder();

        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = nodePath;
        psi.Arguments = "\"" + launchScript + "\"";
        psi.WorkingDirectory = workingDir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;

        using (Process process = new Process())
        {
            process.StartInfo = psi;
            process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null)
                {
                    lock (stdout) { stdout.AppendLine(e.Data); }
                }
            };
            process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null)
                {
                    lock (stderr) { stderr.AppendLine(e.Data); }
                }
            };

            process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();

            // WaitForExit(timeout) waits only for launch.mjs itself, not detached server/index.mjs grandchildren inheriting pipe handles.
            if (!process.WaitForExit(60000))
            {
                try { process.Kill(); } catch { }
                throw new TimeoutException("等待启动脚本响应超时。");
            }

            System.Threading.Thread.Sleep(50);
            process.CancelOutputRead();
            process.CancelErrorRead();

            lock (stdout) { outputText = stdout.ToString().Trim(); }
            lock (stderr) { errorText = stderr.ToString().Trim(); }
            return process.ExitCode;
        }
    }

    private static string ReadBrowserUrl(string browserUrlFile)
    {
        if (!File.Exists(browserUrlFile))
        {
            return null;
        }

        string[] lines = File.ReadAllLines(browserUrlFile, Encoding.ASCII);
        foreach (string line in lines)
        {
            string trimmed = (line ?? string.Empty).Trim();
            if (trimmed.StartsWith("http://localhost:", StringComparison.Ordinal))
            {
                return trimmed;
            }
        }

        return null;
    }

    private static string BuildFailureMessage(string stdout, string stderr)
    {
        if (!string.IsNullOrEmpty(stderr))
        {
            return stderr;
        }
        if (!string.IsNullOrEmpty(stdout))
        {
            return stdout;
        }
        return "启动进程异常退出。";
    }

    private static void ShowError(string message, bool headless)
    {
        if (headless)
        {
            Console.Error.WriteLine(message);
            return;
        }
        MessageBox.Show(message, AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}
