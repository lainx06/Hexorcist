// serial_hello: prints a greeting on the serial port and blinks one LED.
// Target: ATmega328P at 16 MHz. LED on PB5 (pin 13).
// Note: the serial port's transmit side is now modelled, so this program no longer gets COULDN'T TELL for using it.
const int LED_PIN = 13; // PB5
bool ledOn = false;
void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(9600);
}
void loop() {
  Serial.print("hello ");
  ledOn = !ledOn;
  digitalWrite(LED_PIN, ledOn ? HIGH : LOW);
  delay(100);
}
