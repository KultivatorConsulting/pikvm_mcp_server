# switch-port

> MCP Prompt: `switch-port`

Guide for moving between machines on a multi-port KVM switch with `pikvm_list_ports` and `pikvm_switch_port`.

## Purpose

Move between the machines connected to a multi-port KVM switch behind the PiKVM. Screenshots, keyboard and mouse always go to the **active** port.

Only the PiKVM Switch is supported so far, including chained units.

## Tools

| Tool | Parameters | Description |
|------|------------|-------------|
| pikvm_list_ports | *(none)* | Port ids, names, which port is active, and whether video and USB are connected |
| pikvm_switch_port | port *(required)* | Port id from the list (`"2"`, or `"1.2"` for unit 1, port 2 on chained switches) or the exact port name |

## Example Calls

```json
{ "name": "pikvm_list_ports" }

{ "name": "pikvm_switch_port", "arguments": { "port": "2" } }
```

## Procedure

1. Call `pikvm_list_ports` and find the port you need.
2. Finish anything in progress on the current machine, and release any keys or buttons you are holding.
3. Call `pikvm_switch_port`.
4. Call `pikvm_screenshot` and **confirm you are looking at the right machine** before sending any input.
5. Call `pikvm_auto_calibrate` if you need the mouse. Calibration is cleared because each machine has its own screen.

## Tips

- Switching also changes the machine for anyone else using the same PiKVM. If the user hasn't asked for another machine, check with them first.
- If someone switches ports by hand, call `pikvm_clear_calibration` and take a new screenshot.
- The video takes a few seconds to settle after a switch, which `pikvm_switch_port` waits for. If a screenshot is still black, shifted or has wrong colours, wait a moment and take another.
- A warning or error from `pikvm_switch_port` means the change isn't certain. Take a screenshot before doing anything else.
