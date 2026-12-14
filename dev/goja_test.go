// Run through a Go test overlay in the SealChat service package, with VTT_ZIP set.
package service

import (
	"encoding/json"
	"os"
	"testing"

	"sealchat/model"
	"sealchat/pkg/channelapp"
)

type vttNotifier struct{ *recordingNotifier }

func (n vttNotifier) ChannelEvent(owner model.ChannelExtensionStorageOwner, channel string, scope ChannelExtensionScope, id, topic string, payload any, target, sender string) {
	n.EventPublished(owner, channel, scope, id, channel+":"+topic, payload)
}

func TestChannelAppVTTZip(t *testing.T) {
	channelAppFixture(t)
	_, notifier := startTestChannelAppRuntimes(t)
	SetChannelAppNotifier(vttNotifier{notifier})
	app, err := ImportWorldChannelApp(t.Context(), "O", "W", ChannelAppImportSource{ZipPath: os.Getenv("VTT_ZIP")})
	if err != nil {
		t.Fatal(err)
	}
	enabled := true
	caps := []string{"context.read", "backend.call", "events.subscribe", "events.publish", "permissions.read", "storage.read", "storage.write", "realtime"}
	if _, err = PatchWorldChannelApp("O", "W", app.ID, WorldChannelAppPatch{Enabled: &enabled, ApprovedCapabilities: &caps}); err != nil {
		t.Fatal(err)
	}
	instance, err := CreateChannelAppInstance("O", "W", app.ID, ChannelAppInstanceRequest{Scope: "world"})
	if err != nil {
		t.Fatal(err)
	}
	call := func(actor, channel, input, wantErr string) map[string]any {
		t.Helper()
		out, err := InvokeChannelApp(t.Context(), foregroundCall(instance.ID, actor, channel, "vtt", input))
		if channelAppCode(err) != wantErr {
			t.Fatalf("%s/%s %s: %v; wanted %s", actor, channel, input, err, wantErr)
		}
		var result map[string]any
		if err == nil {
			if err := json.Unmarshal(out, &result); err != nil {
				t.Fatal(err)
			}
		}
		return result
	}
	for _, tc := range []struct {
		actor, channel    string
		gm, library, edit bool
	}{
		{"O", "C1", true, true, true},
		{"M1", "C1", true, false, true},
		{"M1", "C2", false, false, true},
		{"M2", "C1", false, false, false},
	} {
		view := call(tc.actor, tc.channel, `{"op":"read","gm":true}`, "")
		if view["gm"] != tc.gm || view["libraryManager"] != tc.library || view["canEdit"] != tc.edit {
			t.Fatalf("%s/%s: gm=%v library=%v edit=%v", tc.actor, tc.channel, view["gm"], view["libraryManager"], view["canEdit"])
		}
	}
	call("O", "C1", `{"op":"switch","id":"Dungeon"}`, "")
	call("M1", "C1", `{"op":"template","id":"Dungeon"}`, channelapp.CodePermissionDenied)
	view := call("O", "C1", `{"op":"read"}`, "")
	frames, _ := json.Marshal([]any{map[string]any{"topic": "vtt", "payload": map[string]any{
		"op": "signal", "kind": "focus", "board": "Dungeon", "revision": view["revision"], "x": 100, "y": 200, "zoom": 1,
	}}})
	req := foregroundCall(instance.ID, "O", "C1", "$realtime", string(frames))
	req.Invocation.Target.Type = channelapp.TargetRealtime
	if _, err := InvokeChannelApp(t.Context(), req); err != nil || !notifier.has("event:"+instance.ID+":C1:sc.rt.vtt") {
		t.Fatalf("missing realtime focus: %v", err)
	}
	call("M1", "C2", `{"op":"switch","id":"Stone","gm":true}`, channelapp.CodePermissionDenied)
	call("M1", "C1", `{"op":"battle","board":"Dungeon","action":"join","ids":["p0","p3"]}`, "")
	call("M1", "C1", `{"op":"battle","board":"Dungeon","action":"next"}`, "")
	if !notifier.has("event:" + instance.ID + ":C1:vtt.changed") {
		t.Fatal("missing channel notification")
	}
	call("M1", "C1", `{"op":"switch","id":"Stone"}`, "")
	for channel, want := range map[string]string{"C1": "Stone", "C2": "Dungeon"} {
		view := call("M1", channel, `{"op":"read"}`, "")
		if view["board"].(map[string]any)["id"] != want {
			t.Fatalf("wrong map in %s", channel)
		}
	}
}
