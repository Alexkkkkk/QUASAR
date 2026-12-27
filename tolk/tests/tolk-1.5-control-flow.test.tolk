import "@acton/testing/expect"

fun sumBeforeStop(stopAt: int): int {
    var current = 0;
    var total = 0;
    while (current < 10) {
        current += 1;
        if (current == stopAt) {
            break;
        }
        total += current;
    }
    return total;
}

fun sumOddNumbers(limit: int): int {
    var current = 0;
    var total = 0;
    while (current < limit) {
        current += 1;
        if (current % 2 == 0) {
            continue;
        }
        total += current;
    }
    return total;
}

fun countAfterInnerBreak(): int {
    var outer = 0;
    var total = 0;
    while (outer < 3) {
        outer += 1;
        var inner = 0;
        while (inner < 3) {
            inner += 1;
            if (inner == 2) {
                break;
            }
            total += 1;
        }
    }
    return total;
}

fun sumRepeatSkippingSecond(): int {
    var current = 0;
    var total = 0;
    repeat (4) {
        current += 1;
        if (current == 2) {
            continue;
        }
        total += current;
    }
    return total;
}

fun sumWithDoWhileContinue(limit: int): int {
    var current = 0;
    var total = 0;
    do {
        current += 1;
        if (current == 2) {
            continue;
        }
        total += current;
    } while (current < limit);
    return total;
}

fun sumUntilMatchBreak(): int {
    var current = 0;
    var total = 0;
    while (current < 5) {
        current += 1;
        match (current) {
            3 => {
                break;
            }
            else => {
                total += current;
            }
        }
    }
    return total;
}

fun sumWithMatchContinue(): int {
    var current = 0;
    var total = 0;
    while (current < 5) {
        current += 1;
        match (current) {
            2 => {
                continue;
            }
            else => {
                total += current;
            }
        }
    }
    return total;
}

get fun `test break stops the loop before the matching value`() {
    expect(sumBeforeStop(4)).toEqual(6);
}

get fun `test continue skips only the current iteration`() {
    expect(sumOddNumbers(6)).toEqual(9);
}

get fun `test nested break exits only the inner loop`() {
    expect(countAfterInnerBreak()).toEqual(3);
}

get fun `test repeat continue consumes only the current repetition`() {
    expect(sumRepeatSkippingSecond()).toEqual(8);
}

get fun `test do while continue still evaluates the loop condition`() {
    expect(sumWithDoWhileContinue(3)).toEqual(4);
}

get fun `test break inside match exits the surrounding loop`() {
    expect(sumUntilMatchBreak()).toEqual(3);
}

get fun `test continue inside match skips only the current iteration`() {
    expect(sumWithMatchContinue()).toEqual(13);
}
