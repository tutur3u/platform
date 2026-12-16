import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula_parser.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula_policy.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';

/// Error the web shows for a cell inside a reference cycle.
const String circularReferenceError = '#CIRC!';
const String divisionByZeroError = '#DIV/0!';
const String valueError = '#VALUE!';

enum SheetDisplayKind {
  empty,
  text,
  number,
  error,

  /// A formula the mobile evaluator does not compute; [SheetCellDisplay.text]
  /// is its source. The web shows the real value.
  unsupported,
}

@immutable
class SheetCellDisplay {
  const SheetCellDisplay(this.kind, this.text);

  static const empty = SheetCellDisplay(SheetDisplayKind.empty, '');

  final SheetDisplayKind kind;
  final String text;

  @override
  bool operator ==(Object other) =>
      other is SheetCellDisplay && other.kind == kind && other.text == text;

  @override
  int get hashCode => Object.hash(kind, text);

  @override
  String toString() => '${kind.name}($text)';
}

/// Formula results for one workbook snapshot. Results are computed lazily,
/// only for cells that are shown or referenced, and memoized; a new
/// snapshot gets a new engine.
class SheetFormulaEngine {
  SheetFormulaEngine(this.workbook);

  final SheetWorkbook workbook;
  late final bool _calculates = webCalculatesWorkbook(workbook);
  final Map<String, _SheetEvaluator> _sheets = {};

  SheetCellDisplay display(SheetWorksheet sheet, SheetCell cell) {
    final source = sheet.source(cell);
    if (source.isEmpty) return SheetCellDisplay.empty;
    if (!sheet.isFormula(cell)) {
      return SheetCellDisplay(
        !sheet.isLiteral(cell) && isCanonicalSheetNumber(source)
            ? SheetDisplayKind.number
            : SheetDisplayKind.text,
        source,
      );
    }
    final unsupported = SheetCellDisplay(SheetDisplayKind.unsupported, source);
    if (!_calculates) return unsupported;
    final evaluator = _sheets.putIfAbsent(
      sheet.id,
      () => _SheetEvaluator(sheet),
    );
    return switch (evaluator.valueOf(cell)) {
      _Number(:final value) => switch (formatSheetNumber(value)) {
        final text? => SheetCellDisplay(SheetDisplayKind.number, text),
        null => unsupported,
      },
      _Text(:final value) => SheetCellDisplay(SheetDisplayKind.text, value),
      _Error(:final code) => SheetCellDisplay(SheetDisplayKind.error, code),
      // Engines disagree on how a bare reference to a blank cell shows.
      _Blank() || _Unsupported() => unsupported,
    };
  }
}

final RegExp _canonicalNumber = RegExp(
  r'^-?(?:0|[1-9]\d{0,14})(?:\.\d{0,14}[1-9])?$',
);
final RegExp _plainNumber = RegExp(
  r'^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$',
);
final RegExp _digit = RegExp('[0-9]');

/// A stored source the web types as a number: it prints back unchanged.
bool isCanonicalSheetNumber(String source) {
  if (!_canonicalNumber.hasMatch(source) || source == '-0') return false;
  final value = double.tryParse(source);
  return value != null && _shortest(value) == source;
}

String _shortest(double value) {
  final text = value.toString();
  return text.endsWith('.0') ? text.substring(0, text.length - 2) : text;
}

/// Display text of a computed number, rounded to 15 significant digits as
/// spreadsheets show them. Null outside the range where engines agree on
/// the printed form (exponent notation, overflow).
String? formatSheetNumber(double value) {
  if (!value.isFinite) return null;
  if (value == 0) return '0';
  final magnitude = value.abs();
  if (magnitude >= 1e15 || magnitude < 1e-6) return null;
  final text = _shortest(double.parse(value.toStringAsPrecision(15)));
  return text.contains('e') ? null : text;
}

sealed class _Value {
  const _Value();
}

final class _Number extends _Value {
  const _Number(this.value);
  final double value;
}

final class _Text extends _Value {
  const _Text(this.value);
  final String value;
}

final class _Blank extends _Value {
  const _Blank();
}

final class _Error extends _Value {
  const _Error(this.code);
  final String code;
}

final class _Unsupported extends _Value {
  const _Unsupported();
}

class _SheetEvaluator {
  _SheetEvaluator(this.sheet);

  final SheetWorksheet sheet;
  final Map<String, FormulaNode?> _parsed = {};
  final Map<String, _Value> _memo = {};
  late final Set<String> _cycles = _findCycles();

  FormulaNode? _formula(String key) =>
      _parsed.putIfAbsent(key, () => parseSheetFormula(sheet.cells[key] ?? ''));

  _Value valueOf(SheetCell cell) {
    final key = cell.a1;
    final cached = _memo[key];
    if (cached != null) return cached;
    final source = sheet.cells[key] ?? '';
    final _Value value;
    if (source.isEmpty) {
      value = const _Blank();
    } else if (!sheet.isFormula(cell)) {
      value = !sheet.isLiteral(cell) && isCanonicalSheetNumber(source)
          ? _Number(double.parse(source))
          : _Text(source);
    } else if (_cycles.contains(key)) {
      value = const _Error(circularReferenceError);
    } else {
      final node = _formula(key);
      value = node == null ? const _Unsupported() : _eval(node);
    }
    return _memo[key] = value;
  }

  _Value _eval(FormulaNode node) => switch (node) {
    NumberNode(:final value) => _Number(value),
    TextNode(:final value) => _Text(value),
    RefNode(:final cell) => valueOf(cell),
    RangeNode() => const _Unsupported(),
    UnaryNode(:final negate, :final operand) => switch (_numeric(
      _eval(operand),
    )) {
      _Number(:final value) => _Number(negate ? -value : value),
      final other => other,
    },
    BinaryNode() => _binary(node),
    CallNode() => _call(node),
  };

  /// Coerces an operand of arithmetic. Text that is plainly a number is
  /// used; text without any digit is `#VALUE!`; other text (dates,
  /// currency, percentages) is left to the web.
  _Value _numeric(_Value value) => switch (value) {
    _Blank() => const _Number(0),
    _Text(:final value) when _plainNumber.hasMatch(value) => _Number(
      double.parse(value),
    ),
    _Text(:final value) when !_digit.hasMatch(value) => const _Error(
      valueError,
    ),
    _Text() => const _Unsupported(),
    _ => value,
  };

  _Value _binary(BinaryNode node) {
    final left = _numeric(_eval(node.left));
    if (left is! _Number) return left;
    final right = _numeric(_eval(node.right));
    if (right is! _Number) return right;
    final a = left.value;
    final b = right.value;
    final double result;
    switch (node.operator) {
      case '+':
        result = a + b;
      case '-':
        result = a - b;
      case '*':
        result = a * b;
      case '/':
        if (b == 0) return const _Error(divisionByZeroError);
        result = a / b;
      default:
        // Engines differ on 0^0, 0^-n and overflow; leave them to the web.
        if (a == 0 && b <= 0) return const _Unsupported();
        result = math.pow(a, b).toDouble();
    }
    return result.isFinite ? _Number(result) : const _Unsupported();
  }

  _Value _call(CallNode node) {
    final count = node.name == 'COUNT';
    final numbers = <double>[];
    _Value? collect(_Value value, {required bool referenced}) {
      switch (value) {
        case _Number(:final value):
          numbers.add(value);
        case _Blank():
          break;
        case _Text(:final value):
          // A reference ignores text; a typed argument is coerced.
          if (referenced) break;
          if (_plainNumber.hasMatch(value)) {
            numbers.add(double.parse(value));
          } else if (_digit.hasMatch(value)) {
            return const _Unsupported();
          } else if (!count) {
            return const _Error(valueError);
          }
        case _Error():
          if (!count) return value;
        case _Unsupported():
          return value;
      }
      return null;
    }

    for (final argument in node.arguments) {
      if (argument is RangeNode || argument is RefNode) {
        final (start, end) = switch (argument) {
          RangeNode(:final start, :final end) => (start, end),
          RefNode(:final cell) => (cell, cell),
          _ => throw StateError('unreachable'),
        };
        for (var row = start.row; row <= end.row; row++) {
          for (var column = start.column; column <= end.column; column++) {
            final stop = collect(
              valueOf(SheetCell(column, row)),
              referenced: true,
            );
            if (stop != null) return stop;
          }
        }
      } else {
        final stop = collect(_eval(argument), referenced: false);
        if (stop != null) return stop;
      }
    }

    double sum() => numbers.fold(0, (total, value) => total + value);
    return switch (node.name) {
      'SUM' => _Number(sum()),
      'AVERAGE' =>
        numbers.isEmpty
            ? const _Error(divisionByZeroError)
            : _Number(sum() / numbers.length),
      'MIN' => _Number(
        numbers.isEmpty ? 0 : numbers.reduce((a, b) => a < b ? a : b),
      ),
      'MAX' => _Number(
        numbers.isEmpty ? 0 : numbers.reduce((a, b) => a > b ? a : b),
      ),
      'COUNT' => _Number(numbers.length.toDouble()),
      _ => const _Unsupported(),
    };
  }

  /// Formula cells inside a reference cycle (a strongly connected component
  /// with more than one cell, or a cell that references itself, including
  /// through a range). The web marks each of them `#CIRC!`.
  Set<String> _findCycles() {
    final formulas = <String, SheetCell>{};
    for (final key in sheet.cells.keys) {
      final cell = parseCanonicalSheetKey(key);
      if (cell != null && sheet.isFormula(cell) && _formula(key) != null) {
        formulas[key] = cell;
      }
    }
    final edges = <String, List<String>>{
      for (final key in formulas.keys)
        key: _dependencies(_formula(key)!, formulas),
    };

    final cycles = <String>{};
    final index = <String, int>{};
    final low = <String, int>{};
    final stack = <String>[];
    final onStack = <String>{};
    var next = 0;

    void connect(String key) {
      index[key] = low[key] = next++;
      stack.add(key);
      onStack.add(key);
      for (final target in edges[key]!) {
        if (!index.containsKey(target)) {
          connect(target);
          low[key] = low[key]! < low[target]! ? low[key]! : low[target]!;
        } else if (onStack.contains(target)) {
          low[key] = low[key]! < index[target]! ? low[key]! : index[target]!;
        }
      }
      if (low[key] != index[key]) return;
      final component = <String>[];
      String member;
      do {
        member = stack.removeLast();
        onStack.remove(member);
        component.add(member);
      } while (member != key);
      if (component.length > 1 || edges[key]!.contains(key)) {
        cycles.addAll(component);
      }
    }

    for (final key in formulas.keys) {
      if (!index.containsKey(key)) connect(key);
    }
    return cycles;
  }

  List<String> _dependencies(
    FormulaNode node,
    Map<String, SheetCell> formulas,
  ) {
    final found = <String>{};
    void visit(FormulaNode node) {
      switch (node) {
        case RefNode(:final cell):
          if (formulas.containsKey(cell.a1)) found.add(cell.a1);
        case RangeNode():
          for (final MapEntry(:key, :value) in formulas.entries) {
            if (node.contains(value)) found.add(key);
          }
        case UnaryNode(:final operand):
          visit(operand);
        case BinaryNode(:final left, :final right):
          visit(left);
          visit(right);
        case CallNode(:final arguments):
          arguments.forEach(visit);
        case NumberNode() || TextNode():
          break;
      }
    }

    visit(node);
    return found.toList(growable: false);
  }
}
