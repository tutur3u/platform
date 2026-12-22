// A step is a generator that yields every command it needs as
// `[command, args, options]` and receives a result shaped like `spawnSync`'s.
// The same step code therefore runs one at a time or beside other steps.

function driveSync(requests, spawn) {
  let step = requests.next();
  while (!step.done) {
    let result;
    try {
      result = spawn(...step.value);
    } catch (error) {
      step = requests.throw(error);
      continue;
    }
    step = requests.next(result);
  }
  return step.value;
}

async function driveAsync(requests, spawn) {
  let step = requests.next();
  while (!step.done) {
    let result;
    try {
      result = await spawn(...step.value);
    } catch (error) {
      step = requests.throw(error);
      continue;
    }
    step = requests.next(result);
  }
  return step.value;
}

module.exports = { driveAsync, driveSync };
