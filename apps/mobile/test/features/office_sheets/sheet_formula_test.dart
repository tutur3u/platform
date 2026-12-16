import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula_parser.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula_policy.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';

SheetWorkbook _book(Map<String, String> cells, {Map<String, bool>? literals}) {
  final sheet = SheetWorksheet(
    id: 's1',
    name: 'Sheet 1',
    columnCount: 26,
    rowCount: 1000,
    cells: cells,
    literals: literals,
  );
  return SheetWorkbook(sheets: [sheet], activeSheetId: 's1');
}

/// Display of [key] after evaluating [cells].
SheetCellDisplay _show(
  Map<String, String> cells,
  String key, {
  Map<String, bool>? literals,
}) {
  final book = _book(cells, literals: literals);
  return SheetFormulaEngine(
    book,
  ).display(book.activeSheet, parseCanonicalSheetKey(key)!);
}

SheetCellDisplay _number(String text) =>
    SheetCellDisplay(SheetDisplayKind.number, text);
SheetCellDisplay _text(String text) =>
    SheetCellDisplay(SheetDisplayKind.text, text);
SheetCellDisplay _error(String text) =>
    SheetCellDisplay(SheetDisplayKind.error, text);
SheetCellDisplay _unsupported(String source) =>
    SheetCellDisplay(SheetDisplayKind.unsupported, source);

/// Evaluates a single formula placed in Z1.
SheetCellDisplay _eval(
  String formula, [
  Map<String, String> cells = const {},
]) => _show({...cells, 'Z1': formula}, 'Z1');

void main() {
  group('arithmetic', () {
    test('follows operator precedence', () {
      expect(_eval('=1+2*3'), _number('7'));
      expect(_eval('=(1+2)*3'), _number('9'));
      expect(_eval('=10-4-3'), _number('3'));
      expect(_eval('=8/4/2'), _number('1'));
      expect(_eval('=2*3^2'), _number('18'));
      expect(_eval('=2^-1'), _number('0.5'));
      expect(_eval('= 1 +  2 '), _number('3'));
      expect(_eval('=-3+5'), _number('2'));
      expect(_eval('=-(2+3)'), _number('-5'));
      expect(_eval('=.5*4'), _number('2'));
      expect(_eval('=1.5e3'), _number('1500'));
    });

    test('shows numbers rounded to 15 significant digits', () {
      expect(_eval('=0.1+0.2'), _number('0.3'));
      expect(_eval('=1/3'), _number('0.333333333333333'));
      expect(_eval('=10/4'), _number('2.5'));
      expect(_eval('=0-0'), _number('0'));
    });

    test('reads referenced cells and coerces blanks to zero', () {
      final cells = {'A1': '2', 'A2': '3', 'B1': '=A1*A2'};
      expect(_eval(r'=A1+$A$2', cells), _number('5'));
      expect(_eval('=b1+1', cells), _number('7'));
      expect(_eval('=A1+C9', cells), _number('2'));
      expect(_eval('=A1', cells), _number('2'));
    });

    test('division by zero, including by a blank cell', () {
      expect(_eval('=1/0'), _error(divisionByZeroError));
      expect(_eval('=1/C1'), _error(divisionByZeroError));
      expect(_eval('=A1+1', {'A1': '=1/0'}), _error(divisionByZeroError));
    });

    test('text operands: numeric text coerces, wordy text is #VALUE!', () {
      expect(_eval('=A1+1', {'A1': '1.50'}), _number('2.5'));
      expect(_eval('="3"*2'), _number('6'));
      expect(_eval('=A1+1', {'A1': 'apples'}), _error(valueError));
      expect(_eval('=A1+1', {'A1': 'Jan 5'}), _unsupported('=A1+1'));
    });

    test('a formula can show text', () {
      expect(_eval('="Total"'), _text('Total'));
      expect(_eval('="say ""hi"""'), _text('say "hi"'));
      expect(_eval('=A1', {'A1': 'hello'}), _text('hello'));
    });
  });

  group('functions', () {
    final cells = {
      'A1': '1',
      'A2': '2',
      'A3': 'text',
      'A5': '4',
      'B1': '=A1*10',
    };

    test(
      'SUM, AVERAGE, MIN, MAX and COUNT ignore blanks and text in ranges',
      () {
        expect(_eval('=SUM(A1:A5)', cells), _number('7'));
        expect(_eval('=AVERAGE(A1:A5)', cells), _number('2.33333333333333'));
        expect(_eval('=MIN(A1:A5)', cells), _number('1'));
        expect(_eval('=MAX(A1:A5,B1)', cells), _number('10'));
        expect(_eval('=COUNT(A1:A5)', cells), _number('3'));
        expect(_eval('=sum(A5:A1)', cells), _number('7'));
        expect(_eval('=SUM(A3)', cells), _number('0'));
      },
    );

    test('typed arguments are coerced', () {
      expect(_eval('=SUM(1,"2",A1)', cells), _number('4'));
      expect(_eval('=COUNT(1,"2","x")'), _number('2'));
      expect(_eval('=SUM("x")'), _error(valueError));
      expect(_eval('=SUM(A1:A2)*2+1', cells), _number('7'));
      expect(_eval('=SUM(MAX(1,5),MIN(2,3))'), _number('7'));
    });

    test('empty inputs', () {
      expect(_eval('=SUM(C1:C9)'), _number('0'));
      expect(_eval('=MIN(C1:C9)'), _number('0'));
      expect(_eval('=MAX(C1:C9)'), _number('0'));
      expect(_eval('=COUNT(C1:C9)'), _number('0'));
      expect(_eval('=AVERAGE(C1:C9)'), _error(divisionByZeroError));
    });

    test('errors propagate except through COUNT', () {
      final withError = {'A1': '1', 'A2': '=1/0'};
      expect(_eval('=SUM(A1:A2)', withError), _error(divisionByZeroError));
      expect(_eval('=MAX(A1:A2)', withError), _error(divisionByZeroError));
      expect(_eval('=COUNT(A1:A2)', withError), _number('1'));
    });
  });

  group('cycles', () {
    test('every cell in a cycle shows #CIRC!', () {
      final cells = {'A1': '=B1+1', 'B1': '=C1+1', 'C1': '=A1+1', 'D1': '5'};
      for (final key in ['A1', 'B1', 'C1']) {
        expect(_show(cells, key), _error(circularReferenceError), reason: key);
      }
      expect(_show(cells, 'D1'), _number('5'));
    });

    test('self references, direct and through a range', () {
      expect(_show({'A1': '=A1'}, 'A1'), _error(circularReferenceError));
      expect(
        _show({'A1': '1', 'A2': '=SUM(A1:A3)'}, 'A2'),
        _error(circularReferenceError),
      );
    });

    test('a COUNT inside the cycle is still a cycle member', () {
      final cells = {'A1': '=COUNT(B1)', 'B1': '=A1'};
      expect(_show(cells, 'A1'), _error(circularReferenceError));
    });

    test('dependents see the error, COUNT outside the cycle skips it', () {
      final cells = {
        'A1': '=B1',
        'B1': '=A1',
        'C1': '=A1+1',
        'D1': '=COUNT(A1:B1)',
      };
      expect(_show(cells, 'C1'), _error(circularReferenceError));
      expect(_show(cells, 'D1'), _number('0'));
    });
  });

  group('unsupported formulas show their source', () {
    const sources = [
      '=Sheet2!A1',
      "='My Sheet'!A1",
      '=IF(A1>0,1,2)',
      '=ROUND(1.5,0)',
      '=A1&"x"',
      '=50%',
      '=1<2',
      '=TRUE',
      '=A1:A3',
      '=A1:A3+1',
      '=-2^2',
      '=2^3^2',
      '=0^0',
      '=SUM()',
      '=SUM(1,,2)',
      '=SUM (1)',
      '=A1 B1',
      '=A:A',
      '=A2000',
      '=BZ1',
      '=myName',
      '=(1',
      '=10^400',
      '=1e300*1e300',
      '=1/3*1e-9',
    ];
    for (final source in sources) {
      test(source, () => expect(_eval(source), _unsupported(source)));
    }

    test('a reference to an unsupported formula is unsupported too', () {
      expect(_eval('=A1+1', {'A1': '=ROUND(1.5,0)'}), _unsupported('=A1+1'));
      expect(
        _eval('=SUM(A1:A2)', {'A1': '=IF(1,2,3)'}),
        _unsupported('=SUM(A1:A2)'),
      );
    });

    test('a bare reference to a blank cell', () {
      expect(_eval('=C5'), _unsupported('=C5'));
    });

    test('a workbook the web would not calculate shows every formula', () {
      final book = _book({
        'A1': '2',
        'A2': '=A1*2',
        'A3': '=VLOOKUP(1,A1:A2,1)',
      });
      expect(webCalculatesWorkbook(book), isFalse);
      final engine = SheetFormulaEngine(book);
      expect(
        engine.display(book.activeSheet, const SheetCell(0, 1)),
        _unsupported('=A1*2'),
      );
    });

    test('the web limits the number of formulas', () {
      final cells = {for (var row = 1; row <= 257; row++) 'A$row': '=1+1'};
      expect(webCalculatesWorkbook(_book(cells)), isFalse);
      cells.remove('A257');
      expect(webCalculatesWorkbook(_book(cells)), isTrue);
    });
  });

  group('plain cells', () {
    test('canonical numbers right-align, other text stays text', () {
      expect(_show({'A1': '42'}, 'A1'), _number('42'));
      expect(_show({'A1': '-0.5'}, 'A1'), _number('-0.5'));
      expect(_show({'A1': '1.50'}, 'A1'), _text('1.50'));
      expect(_show({'A1': '007'}, 'A1'), _text('007'));
      expect(_show({}, 'A1'), SheetCellDisplay.empty);
    });

    test('literal cells are never evaluated', () {
      expect(
        _show({'A1': '=1+1'}, 'A1', literals: {'A1': true}),
        _text('=1+1'),
      );
      expect(
        _show({'A1': '=1+1', 'B1': '=A1'}, 'B1', literals: {'A1': true}),
        _text('=1+1'),
      );
    });
  });

  test('the parser accepts the subset and rejects the rest', () {
    expect(parseSheetFormula('=SUM(A1:B3, 2)'), isA<CallNode>());
    expect(parseSheetFormula(r'=$A$1*2'), isA<BinaryNode>());
    expect(parseSheetFormula('=AVERAGE(A1:A3)/0'), isA<BinaryNode>());
    expect(parseSheetFormula('=1 2'), isNull);
    expect(parseSheetFormula('1+1'), isNull);
    expect(parseSheetFormula('=${'1+' * 300}1'), isNull);
  });

  test('evaluation is lazy and memoized for a large sheet', () {
    final cells = <String, String>{
      for (var row = 1; row <= 1000; row++) 'A$row': '$row',
      'B1': '=SUM(A1:A1000)',
    };
    final book = SheetWorkbook(
      sheets: [
        SheetWorksheet(
          id: 's1',
          name: 'Sheet 1',
          columnCount: 26,
          rowCount: 1000,
          cells: cells,
        ),
      ],
      activeSheetId: 's1',
    );
    final engine = SheetFormulaEngine(book);
    final watch = Stopwatch()..start();
    for (var i = 0; i < 100; i++) {
      engine.display(book.activeSheet, const SheetCell(1, 0));
    }
    expect(
      engine.display(book.activeSheet, const SheetCell(1, 0)),
      _number('500500'),
    );
    expect(watch.elapsedMilliseconds, lessThan(500));
  });
}
