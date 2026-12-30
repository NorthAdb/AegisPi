using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

// Windows x64. Join the job before spawning Git, so the limits cover startup.
// The sole non-inheritable handle is closed by the OS on supervisor exit.
static class GitReader {
    [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] info, int size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool inside);

    static void Pump(System.IO.Stream source, System.IO.Stream target) {
        byte[] buffer = new byte[8192];
        int n;
        while ((n = source.Read(buffer, 0, buffer.Length)) > 0) {
            target.Write(buffer, 0, n);
            target.Flush();
        }
        target.Close();
    }

    static int Main() {
        try {
            if (IntPtr.Size != 8) return 1;
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            byte[] limits = new byte[144];
            // Per-process CPU time, active processes, process memory, kill on close.
            BitConverter.GetBytes(20000000L).CopyTo(limits, 0);
            BitConverter.GetBytes(0x210a).CopyTo(limits, 16);
            BitConverter.GetBytes(2).CopyTo(limits, 40);
            BitConverter.GetBytes(134217728L).CopyTo(limits, 112);
            if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, limits, limits.Length)
                || !AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle)) return 2;
#if UCRT
            const string binary = @"C:\Program Files\Git\ucrt64\bin\git.exe";
#else
            const string binary = @"C:\Program Files\Git\mingw64\bin\git.exe";
#endif
            var info = new ProcessStartInfo(binary,
                "--no-pager --no-replace-objects cat-file --batch-command") {
                // Inherit the already hidden console. A separate console would add
                // another conhost process under Git.
                UseShellExecute = false, CreateNoWindow = false,
                RedirectStandardInput = true, RedirectStandardOutput = true
            };
            using (Process git = Process.Start(info)) {
                bool inside;
                if (!IsProcessInJob(git.Handle, job, out inside) || !inside) return 3;
                var input = System.Threading.Tasks.Task.Run(() => Pump(Console.OpenStandardInput(), git.StandardInput.BaseStream));
                var output = System.Threading.Tasks.Task.Run(() => Pump(git.StandardOutput.BaseStream, Console.OpenStandardOutput()));
                if (!git.WaitForExit(12000) || !input.Wait(500) || !output.Wait(500)) return 5;
                return git.ExitCode;
            }
        } catch { return 4; }
    }
}
