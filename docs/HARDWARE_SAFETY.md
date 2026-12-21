# Hardware Safety Requirements — MANDATORY

> **CRITICAL ELECTRICAL SAFETY NOTICE**
> Do **NOT** connect an ESP32 GPIO pin or a hobby/generic 5V relay module directly to a washing machine's AC mains supply or induction motor.

## Mandatory Engineering Controls Before Connecting a Real Washer
1. **Qualified Electrical Engineer Sign-Off**: All mains-level wiring, panel enclosures, earthing/grounding, RCD/ELCB/MCB sizing, and contactor interfaces must be designed, installed, and certified by a licensed electrical engineer in Bangladesh.
2. **Electrically Isolated Control Interface**:
   - ESP32 drives only low-voltage opto-isolated control signals (e.g., 5V/24V DC control coil) into an industrial DIN-rail contactor / engineered machine interface board.
   - Preserve the washing machine manufacturer's internal thermal overload, door lock solenoid, and control board safety interlocks.
3. **Independent Physical Emergency Stop**:
   - Install a hardwired, mushroom-head normally-closed (NC) Emergency Stop button directly in series with the contactor coil / mains control supply.
   - A software `EMERGENCY_STOP` MQTT command is **supplementary** and never replaces a physical E-stop.
4. **Hardware Interlocks & Protection**:
   - Door/lid closed interlock sensor (`PIN_DOOR_INTERLOCK`)
   - Water leak pan detector (`PIN_WATER_LEAK`)
   - Overcurrent sensing (`PIN_CURRENT_ADC` / CT clamp) + circuit breaker
   - Surge protection & isolated 5V/3.3V industrial power supply
5. **Safe Power-Loss Recovery**:
   - On boot (`setup()`), ESP32 firmware unconditionally forces `PIN_RELAY_CONTROL` `LOW` (OFF) and checks persistent flash (`Preferences`).
   - Machines **never** auto-resume an interrupted wash cycle upon power restoration.
6. **Benchtop Development Mode**:
   - Keep `#define TEST_MODE 1` in `firmware/esp32/include/config.h` when testing with a low-voltage LED/resistor load.
