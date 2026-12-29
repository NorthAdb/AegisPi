using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

// One unnamed, non-inheritable handle held only by this supervisor. The
// dedicated worker has no command until both admission checks have passed.
public static class ForegroundJob {
    [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] info, int size);
    [DllImport("kernel32.dll")] static extern bool QueryInformationJobObject(IntPtr job, int kind, [Out] byte[] info, int size, IntPtr length);
    [DllImport("kernel32.dll")] static extern bool GetHandleInformation(IntPtr handle, out uint flags);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool inside);
    [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr job, uint status);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    static void Check(bool ok) {
        if (!ok) throw new InvalidOperationException();
    }
    static void Verify(IntPtr job, IntPtr worker) {
        uint flags;
        bool inside;
        byte[] limits = new byte[144];
        Check(GetHandleInformation(job, out flags) && (flags & 1) == 0);
        Check(QueryInformationJobObject(job, 9, limits, limits.Length, IntPtr.Zero));
        Check(BitConverter.ToUInt32(limits, 16) == 0x2000);
        Check(IsProcessInJob(worker, job, out inside) && inside);
    }
    static void Reap(IntPtr job) {
        Check(TerminateJobObject(job, 1));
        byte[] accounting = new byte[48];
        for (int i = 0; i < 150; i++) {
            Check(QueryInformationJobObject(job, 1, accounting, accounting.Length, IntPtr.Zero));
            if (BitConverter.ToUInt32(accounting, 40) == 0) return;
            Thread.Sleep(10);
        }
        throw new TimeoutException();
    }
    public static void Run(string node, string script, int host, long deadline) {
        Check(IntPtr.Size == 8);
        using (Process owner = Process.GetProcessById(host))
        using (Process worker = new Process()) {
            Check(!owner.HasExited);
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            Check(job != IntPtr.Zero);
            try {
                // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on x64, LimitFlags at +16.
                byte[] limits = new byte[144];
                BitConverter.GetBytes(0x2000).CopyTo(limits, 16);
                Check(SetInformationJobObject(job, 9, limits, limits.Length));
                worker.StartInfo = new ProcessStartInfo(node, "\"" + script + "\"") {
                    UseShellExecute = false, CreateNoWindow = true,
                    RedirectStandardInput = true, RedirectStandardOutput = true
                };
                Check(worker.Start());
                try {
                    Check(AssignProcessToJobObject(job, worker.Handle));
                    Verify(job, worker.Handle);
                    Console.WriteLine("ready " + worker.Id);
                    var request = Task.Run(() => Console.ReadLine());
                    Task<string> stop = null;
                    var result = worker.StandardOutput.ReadLineAsync();
                    while (!owner.HasExited && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() < deadline) {
                        if (stop == null && request.IsCompleted) {
                            if (request.Result == null) break;
                            Verify(job, worker.Handle);
                            if (owner.HasExited) break;
                            worker.StandardInput.WriteLine(request.Result);
                            worker.StandardInput.Close();
                            stop = Task.Run(() => Console.ReadLine());
                        }
                        if (stop != null && stop.IsCompleted) break;
                        if (worker.WaitForExit(15)) {
                            if (worker.ExitCode == 0 && result.Wait(200) && result.Result != null)
                                Console.WriteLine(result.Result);
                            break;
                        }
                    }
                } finally {
                    Reap(job);
                    if (!worker.HasExited) worker.Kill();
                    Check(worker.WaitForExit(500));
                    Console.WriteLine("clean");
                }
            } finally { CloseHandle(job); }
        }
    }
}
