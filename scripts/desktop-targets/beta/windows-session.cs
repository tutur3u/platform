using System;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

// Read native Windows identity and known folders without trusting environment
// variables. Failure is not a standard-user confirmation.
internal static class WindowsSession {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetCurrentPackageFamilyName(ref uint length, StringBuilder name);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetCurrentPackagePath(ref uint length, StringBuilder path);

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
            // A child of a packaged app belongs to the same package, and only
            // Windows says which one. 15700 means that there is none.
            var family = new StringBuilder(256);
            var path = new StringBuilder(1024);
            uint familyLength = 256, pathLength = 1024;
            var found = GetCurrentPackageFamilyName(ref familyLength, family);
            if (found == 15700) return 0;
            if (found != 0 || GetCurrentPackagePath(ref pathLength, path) != 0) return 4;
            Console.WriteLine(family.ToString());
            Console.WriteLine(path.ToString());
            return 0;
        }
    }
}
