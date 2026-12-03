// ATmega328P at 16 MHz
void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
}
void loop() {
  int btn = digitalRead(2);
  digitalWrite(13, btn == LOW ? HIGH : LOW);
  Serial.print("button=");
  Serial.print(btn == LOW ? 1 : 0);
  Serial.print(" led=");
  Serial.print(btn == LOW ? 1 : 0);
  Serial.println(" | debug status, every loop");
}
