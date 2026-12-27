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

get fun `test break stops the loop before the matching value`() {
    expect(sumBeforeStop(4)).toEqual(6);
}

get fun `test continue skips only the current iteration`() {
    expect(sumOddNumbers(6)).toEqual(9);
}

get fun `test nested break exits only the inner loop`() {
    expect(countAfterInnerBreak()).toEqual(3);
}
