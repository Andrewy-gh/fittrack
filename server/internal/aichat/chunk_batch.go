package aichat

import (
	"strings"
	"sync"
	"time"
)

// The provider callback and the deadline share a single writer. finish joins
// an in-flight commit and transfers the uncommitted suffix to the terminal tx.
type chunkBatch struct {
	mu       sync.Mutex
	pending  strings.Builder
	deadline time.Time
	timer    *time.Timer
	started  bool
	err      error
	flush    func(string) error
	cancel   func()
}

func (b *chunkBatch) append(delta string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.err != nil || delta == "" {
		return b.err
	}
	if b.timer != nil && !time.Now().Before(b.deadline) {
		b.commit()
		if b.err != nil {
			return b.err
		}
	}
	b.pending.WriteString(delta)
	if !b.started || b.pending.Len() >= 4096 {
		b.started = true
		b.commit()
	} else if b.timer == nil {
		// Reserve 20 ms of the 200 ms budget for scheduling and checkout.
		deadline := time.Now().Add(180 * time.Millisecond)
		b.deadline = deadline
		b.timer = time.AfterFunc(time.Until(deadline), func() {
			b.mu.Lock()
			defer b.mu.Unlock()
			if b.timer != nil && b.deadline == deadline {
				b.commit()
			}
		})
	}
	return b.err
}

func (b *chunkBatch) commit() {
	if b.timer != nil {
		b.timer.Stop()
		b.timer = nil
	}
	b.err = b.flush(b.pending.String())
	b.pending.Reset()
	if b.err != nil {
		b.cancel()
	}
}

func (b *chunkBatch) finish() (string, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.timer != nil {
		b.timer.Stop()
		b.timer = nil
	}
	return b.pending.String(), b.err
}
