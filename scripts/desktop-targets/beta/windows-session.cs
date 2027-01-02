using System;
using System.Security.Principal;
using System.Text;

// Read native Windows identity and known folders without trusting environment
// variables. Failure is not a standard-user confirmation.
internal static class WindowsSession {
    public static int Main() {
        using (var user = WindowsIdentity.GetCurrent()) {
            var principal = new WindowsPrincipal(user);
            if (user.IsSystem || !user.IsAuthenticated ||
                principal.IsInRole(WindowsBuiltInRole.Administrator)) return 2;
            var windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
            var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (windows.Length == 0 || local.Length == 0) return 3;
            Console.OutputEncoding = new UTF8Encoding(false);
            Console.WriteLine(windows);
            Console.WriteLine(local);
            return 0;
        }
    }
}
