// ATmega328P at 16 MHz

static int lastButton = HIGH;

void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
}

void loop() {
  int btn = digitalRead(2);
  digitalWrite(13, btn == LOW ? HIGH : LOW);
  if (btn != lastButton) {
    if (btn == LOW) {
      Serial.print("B1\n");
    } else {
      Serial.print("B0\n");
    }
    lastButton = btn;
  }
}
