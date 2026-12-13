package aichat

import (
	"net/http"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/aichat/streamevent"
)

type sseWriter struct {
	w           http.ResponseWriter
	controller  *http.ResponseController
	nextEventID int
}

func newSSEWriter(w http.ResponseWriter) *sseWriter {
	return &sseWriter{
		w:          w,
		controller: http.NewResponseController(w),
	}
}

func (s *sseWriter) prepareHeaders() {
	headers := s.w.Header()
	headers.Set("Content-Type", "text/event-stream")
	headers.Set("Cache-Control", "no-cache")
	headers.Set("Connection", "keep-alive")
	headers.Set("X-Accel-Buffering", "no")
}

func (s *sseWriter) disableWriteTimeout() error {
	return s.controller.SetWriteDeadline(time.Time{})
}

func (s *sseWriter) write(event streamevent.Event) error {
	s.nextEventID++
	if err := event.WriteFrame(s.w, s.nextEventID); err != nil {
		return err
	}
	return s.controller.Flush()
}
