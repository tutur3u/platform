using System;
using System.Runtime.InteropServices;

// Changes the scaling of the first screen while Windows runs, as Settings does.
public static class Scaling {
    static readonly int[] Steps = { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };

    [StructLayout(LayoutKind.Sequential)] public struct Header {
        public int Type; public uint Size; public uint AdapterLow; public int AdapterHigh; public uint Id;
    }
    [StructLayout(LayoutKind.Sequential)] public struct Get { public Header Header; public int Min, Current, Max; }
    [StructLayout(LayoutKind.Sequential)] public struct Put { public Header Header; public int Relative; }

    [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
    [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint paths, byte[] path, ref uint modes, byte[] mode, IntPtr topology);
    [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref Get info);
    [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo(ref Put info);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct Mode {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device;
        public ushort Spec, Driver, Size, Extra; public uint Fields;
        public int X, Y; public uint Orientation, Fixed;
        public short Color, Duplex, YResolution, TTOption, Collate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Form;
        public ushort LogPixels; public uint Bits, Width, Height, Flags, Frequency, IcmMethod, IcmIntent, Media, Dither, Reserved1, Reserved2, PanningWidth, PanningHeight;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string device, int number, ref Mode mode);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettings(ref Mode mode, uint flags);

    public static string Resize(uint width, uint height) {
        var mode = new Mode();
        mode.Size = (ushort)Marshal.SizeOf(typeof(Mode));
        if (!EnumDisplaySettings(null, -1, ref mode)) return "the screen can't be read";
        mode.Width = width;
        mode.Height = height;
        mode.Fields = 0x180000;
        return ChangeDisplaySettings(ref mode, 0) == 0 ? "ok" : "the screen refused";
    }

    public static void Aware() { SetProcessDpiAwarenessContext(new IntPtr(-4)); }

    /** "ok", or why the scaling stayed. */
    public static string Set(int percent) {
        uint paths, modes;
        if (GetDisplayConfigBufferSizes(2, out paths, out modes) != 0 || paths == 0) return "no screen to ask";
        byte[] path = new byte[paths * 72], mode = new byte[modes * 64];
        if (QueryDisplayConfig(2, ref paths, path, ref modes, mode, IntPtr.Zero) != 0) return "the screen did not answer";
        var get = new Get();
        get.Header.Type = -3;
        get.Header.Size = (uint)Marshal.SizeOf(typeof(Get));
        get.Header.AdapterLow = BitConverter.ToUInt32(path, 0);
        get.Header.AdapterHigh = BitConverter.ToInt32(path, 4);
        get.Header.Id = BitConverter.ToUInt32(path, 8);
        if (DisplayConfigGetDeviceInfo(ref get) != 0) return "the scaling can't be read";
        // Min is the way from the recommended step down to 100 percent.
        int recommended = -get.Min;
        int relative = Array.IndexOf(Steps, percent) - recommended;
        if (relative < get.Min || relative > get.Max) return "this screen does not offer " + percent + " percent";
        var put = new Put();
        put.Header = get.Header;
        put.Header.Type = -4;
        put.Header.Size = (uint)Marshal.SizeOf(typeof(Put));
        put.Relative = relative;
        return DisplayConfigSetDeviceInfo(ref put) == 0 ? "ok" : "Windows refused the change";
    }
}
