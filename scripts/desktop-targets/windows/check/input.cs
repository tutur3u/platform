using System;
using System.Runtime.InteropServices;
using System.Threading;

// Mouse and keyboard of the journey.
public static class Person {
    [StructLayout(LayoutKind.Sequential)] struct Key { public ushort Vk, Scan; public uint Flags, Time; public IntPtr Extra; public long Padding; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint Type; public Key Key; }
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
    [DllImport("user32.dll")] static extern short VkKeyScan(char c);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    public static void Aware() { SetProcessDpiAwarenessContext(new IntPtr(-4)); }

    static void Send(ushort vk, ushort scan, uint flags) {
        var input = new Input[] { new Input { Type = 1, Key = new Key { Vk = vk, Scan = scan, Flags = flags } } };
        if (SendInput(1, input, Marshal.SizeOf(typeof(Input))) != 1) throw new InvalidOperationException("Input refused");
    }

    public static void Click(int x, int y) {
        SetCursorPos(x, y);
        Thread.Sleep(100);
        mouse_event(2, 0, 0, 0, UIntPtr.Zero);
        mouse_event(4, 0, 0, 0, UIntPtr.Zero);
    }

    /** The letters as they are, as a paste or an on-screen keyboard gives them. */
    public static void Write(string text) {
        foreach (char c in text) { Send(0, c, 4); Send(0, c, 6); Thread.Sleep(20); }
    }

    /** Real keys, which an input method can change. Small letters and spaces. */
    public static void Keys(string text) {
        foreach (char c in text) {
            ushort vk = (ushort)(VkKeyScan(c) & 0xff);
            ushort scan = (ushort)MapVirtualKey(vk, 0);
            Send(vk, scan, 0); Send(vk, scan, 2); Thread.Sleep(80);
        }
    }

    public static void Paste() { Send(17, 29, 0); Send(86, 47, 0); Send(86, 47, 2); Send(17, 29, 2); }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadKeyboardLayout(string id, uint flags);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    /** Switches the window to Vietnamese, as the language button of Windows does. */
    public static void Vietnamese(IntPtr window) {
        PostMessage(window, 0x50, IntPtr.Zero, LoadKeyboardLayout("0000042a", 1));
    }

    public static void Enter() { Send(13, 28, 0); Send(13, 28, 2); }
}
