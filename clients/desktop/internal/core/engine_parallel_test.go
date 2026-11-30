package core

import "testing"

func TestParallelismFromTheEnvironment(t *testing.T) {
	for _, c := range []struct {
		env  string
		want int
	}{{"", 1}, {"0", 1}, {"x", 1}, {"2", 2}, {" 3 ", 3}, {"99", 8}} {
		t.Setenv(ParallelEnv, c.env)
		if got := parallelism(); got != c.want {
			t.Errorf("%s=%q: %d, want %d", ParallelEnv, c.env, got, c.want)
		}
	}
}
