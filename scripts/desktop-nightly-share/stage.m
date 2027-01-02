// Made-up windows, the pointer, and what macOS says about the windows of one
// program that are on the screen: number, height and name.
#import <Cocoa/Cocoa.h>

static NSWindow *sample(NSString *title, NSColor *colour, NSRect place) {
  NSWindow *window = [[NSWindow alloc] initWithContentRect:place
                                                 styleMask:NSWindowStyleMaskTitled
                                                   backing:NSBackingStoreBuffered
                                                     defer:NO];
  window.title = title;
  window.backgroundColor = colour;
  window.releasedWhenClosed = NO;
  [window orderFrontRegardless];
  return window;
}

int main(int count, char **given) {
  @autoreleasepool {
    if (count == 4 && !strcmp(given[1], "point")) {
      CGWarpMouseCursorPosition(CGPointMake(atof(given[2]), atof(given[3])));
      return 0;
    }
    if (count == 3 && !strcmp(given[1], "shown")) {
      NSArray *all = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID));
      for (NSDictionary *one in all) {
        if ([one[(id)kCGWindowOwnerPID] intValue] != atoi(given[2]) || [one[(id)kCGWindowAlpha] doubleValue] <= 0) continue;
        int height = [one[(id)kCGWindowBounds][@"Height"] intValue];
        printf("%d %d %s\n", [one[(id)kCGWindowNumber] intValue], height, [one[(id)kCGWindowName] ?: @"" UTF8String]);
      }
      return 0;
    }
    static NSMutableArray *windows;
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    windows = [NSMutableArray new];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      for (NSUInteger at = 0; at < NSScreen.screens.count; at += 1) {
        NSRect any = NSMakeRect(0, 0, 380, 260);
        NSWindow *plan = sample([NSString stringWithFormat:@"Sample plan %lu", at + 1], NSColor.systemOrangeColor, any);
        // Stays in sight on a screen that the app fills.
        plan.level = NSFloatingWindowLevel;
        [windows addObject:plan];
        [windows addObject:sample([NSString stringWithFormat:@"Sample notes %lu", at + 1], NSColor.systemTealColor, any)];
      }
      // A screen that was just added may still move, and its windows with it.
      [NSTimer scheduledTimerWithTimeInterval:1 repeats:YES block:^(NSTimer *timer) {
        NSArray<NSScreen *> *screens = NSScreen.screens;
        for (NSUInteger at = 0; at < windows.count && at / 2 < screens.count; at += 1) {
          NSPoint origin = screens[at / 2].frame.origin;
          NSPoint to = NSMakePoint(origin.x + 40 + (at % 2) * 440, origin.y + 80);
          if (!NSEqualPoints([windows[at] frame].origin, to)) [windows[at] setFrameOrigin:to];
        }
      }];
      printf("screens %lu\n", (unsigned long)NSScreen.screens.count);
      fflush(stdout);
    });
    [NSApp run];
  }
  return 0;
}
