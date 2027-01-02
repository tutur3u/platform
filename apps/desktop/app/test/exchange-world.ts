// The exchange, the processes, their ends and the lock are the real ones. Only
// what macOS says about signatures is given, and each fault at its exact place.
export const worldOf = (program: string) => String.raw`
require 'open3'
require 'fiddle'
require 'fileutils'
FAULT = ENV['FAULT'].to_s
def ok; status = Object.new; def status.success?; true; end; status; end
def system(*args)
  raise unless args.first == '/usr/bin/codesign'
  return false if args.last == ARGV[0] &&
    File.read(File.join(ARGV[0], 'marker')) == FAULT[/refused: (\w+)/, 1]
  if FAULT == 'killed after the exchange' && args.last == ARGV[0] &&
      File.read(File.join(ARGV[0], 'marker')) == 'next'
    Process.kill('KILL', $$)
  end
  true
end
def Open3.capture3(*args)
  case args.first
  when '/bin/ps'
    left = ENV['LEFT'].to_s
    # Something that starts there only after the app was told to quit.
    left = '' if FAULT == 'comes later' && ($looks = $looks.to_i + 1) == 1
    return [left.empty? ? 'other' : left.split(' ', 4).last, '', ok] if args.last == 'comm='
    ["1 0 0 other\n" + left, '', ok]
  when '/usr/bin/find', '/usr/bin/ssh-add'
    Process.kill('KILL', $$) if FAULT == 'killed before the exchange'
    ['', '', ok]
  when '/usr/bin/ruby' then ['a' * 40 + "\n", '', ok]
  when '/usr/sbin/spctl' then ['', 'source=Notarized Developer ID', ok]
  else raise
  end
end
def self.sleep(seconds)
  Process.kill('KILL', $$) if FAULT == 'killed during the trial'
  Kernel.sleep([seconds, 0.1].min)
end
class << File
  prepend(Module.new do
    def open(path, *rest, &block)
      Process.kill('KILL', $$) if FAULT == 'killed after the proof' &&
        File.basename(path.to_s) == 'installed.json.new'
      full = ENV['FULL'].to_s.split(',')
      raise Errno::ENOSPC if full.include?(File.basename(path.to_s).delete_suffix('.new'))
      super
    end
  end)
end
Fiddle::Function.prepend(Module.new do
  def call(*args)
    return super if args.length != 3 || args[2] == 1
    if args[2] == 2
      $exchanges = $exchanges.to_i + 1
      return -1 if FAULT == 'no way back' && $exchanges == 2
      ending = FAULT[/killed (before|after) exchange #{$exchanges}/, 1]
      Process.kill('KILL', $$) if ending == 'before'
      super if ending
      Process.kill('KILL', $$) if ending
      return -1 if FAULT.start_with?('never')
      if FAULT == 'somebody else'
        File.rename(ARGV[0], ARGV[0] + '.first')
        FileUtils.cp_r(ARGV[0] + '.first', ARGV[0])
        return -1
      end
      return super
    end
    path = ARGV[0] + '/Contents/MacOS/${program}'
    args[1][0, path.bytesize] = path
    path.bytesize
  end
end)
`;
