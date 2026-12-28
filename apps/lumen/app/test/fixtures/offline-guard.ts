// The guardian of the app with the program that the test gives it, in a process of its own: it ends the process it is in.
import { guardService } from '../../src/desktop/guardian';

guardService(['0', 'off'], process.argv[2]);
