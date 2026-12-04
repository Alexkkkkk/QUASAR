message Increment {}

contract Counter {
    id: Int;
    total: Int;

    init(id: Int) {
        self.id = id;
        self.total = 0;
    }

    get fun total(): Int { return self.total; }
    get fun id(): Int { return self.id; }

    receive() {} // empty receive for deployment

    receive(msg: Increment) {
        self.total += 1;
    }
}
