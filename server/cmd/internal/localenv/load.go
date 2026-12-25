package localenv

import (
	"fmt"
	"os"

	"github.com/joho/godotenv"
)

// Load reads optional command environment files in precedence order.
func Load() error {
	var files []string
	for _, path := range []string{".env", "setenv.sh"} {
		if _, err := os.Stat(path); err == nil {
			files = append(files, path)
		}
	}
	if len(files) == 0 {
		return nil
	}
	if err := godotenv.Load(files...); err != nil {
		return fmt.Errorf("load %v: %w", files, err)
	}
	return nil
}
