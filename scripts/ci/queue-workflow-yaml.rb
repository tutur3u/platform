# Reads one workflow from standard input and prints it as JSON. Psych supplies
# only the syntax tree. Whatever another YAML parser could read in another way
# is refused, because GitHub does not use this one.
require 'json'
require 'psych'

LIMIT = 256 * 1024
# YAML 1.1 reads these plain words as booleans, null or merge keys.
WORDS = /\A(?:~|=|<<|y|n|yes|no|on|off|true|false|null|[-+]?\.(?:inf|nan))\z/i.freeze
# Octal, hexadecimal, base 60, dates, exponents and digits with separators.
NUMBERS = /\A(?=.*\d)(?:[-+.\d][-+.,:\d_eob]*|[-+]?0x[\h_]+)\z/i.freeze

def refuse(node, reason)
  abort("YAML line #{node.start_line + 1}: #{reason}")
end

def scalar(node)
  return node.value unless node.style == Psych::Nodes::Scalar::PLAIN

  case node.value
  when '', 'null' then nil
  when 'true' then true
  when 'false' then false
  when /\A(?:0|-?[1-9]\d{0,14})\z/ then node.value.to_i
  # Versions are text everywhere. A decimal stays text to keep its zeros.
  when /\A(?:0|[1-9]\d*)(?:\.\d+)+\z/ then node.value
  when WORDS, NUMBERS then refuse(node, "ambiguous value #{node.value.inspect}")
  else node.value
  end
end

def key(node)
  refuse(node, 'a key is not plain text') unless node.is_a?(Psych::Nodes::Scalar)
  return 'on' if node.value == 'on'

  value = scalar(node)
  refuse(node, 'a key is not plain text') unless value.is_a?(String) && !value.empty?
  value
end

def read(node)
  refuse(node, 'an alias') if node.is_a?(Psych::Nodes::Alias)
  refuse(node, 'an anchor or tag') if node.anchor || node.tag
  case node
  when Psych::Nodes::Scalar then scalar(node)
  when Psych::Nodes::Sequence then node.children.map { |child| read(child) }
  when Psych::Nodes::Mapping
    seen = {}
    node.children.each_slice(2).map do |name, value|
      refuse(name, 'an anchor, alias or tag') if name.is_a?(Psych::Nodes::Alias) || name.anchor || name.tag
      text = key(name)
      refuse(name, "duplicate key #{text.inspect}") if seen[text.downcase]
      seen[text.downcase] = true
      [text, read(value)]
    end.to_h
  end
end

text = String.new($stdin.read(LIMIT + 1).to_s, encoding: 'UTF-8')
abort('The workflow is empty, too large or not UTF-8') if text.empty? || text.bytesize > LIMIT || !text.valid_encoding?
documents = Psych.parse_stream(text).children
abort('Expected one YAML document') unless documents.length == 1
puts JSON.generate(read(documents[0].children[0]))
