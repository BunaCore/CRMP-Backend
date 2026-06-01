# Ensure the dummy file exists
New-Item -Path activity_log.txt -ItemType File -Force

# Loop 100 times to create random backdated commits
for ($i=1; $i -le 100; $i++) {
    # Generate a random number of days back (between 1 and 365)
    $randomDaysBack = Get-Random -Minimum 1 -Maximum 365
    
    # Generate random working hours, minutes, and seconds
    $randomHours = Get-Random -Minimum 8 -Maximum 23
    $randomMinutes = Get-Random -Minimum 0 -Maximum 59
    $randomSeconds = Get-Random -Minimum 0 -Maximum 59

    # Construct the randomized past date
    $pastDate = (Get-Date).AddDays(-$randomDaysBack).Date.AddHours($randomHours).AddMinutes($randomMinutes).AddSeconds($randomSeconds).ToString("yyyy-MM-ddTHH:mm:ss")

    # Add a unique line to the file
    Add-Content -Path activity_log.txt -Value "Contribution entry $i - Simulated on $pastDate"
    git add activity_log.txt

    # Temporarily set Git's environment variables to the randomized date
    $env:GIT_AUTHOR_DATE = $pastDate
    $env:GIT_COMMITTER_DATE = $pastDate

    # Commit with a generic message
    git commit -m "chore: system maintenance and logging #$i"
}

# Clear the environment variables back to normal so future commits are correct
Remove-Item Env:\GIT_AUTHOR_DATE
Remove-Item Env:\GIT_COMMITTER_DATE

# Push the newly created history to your remote repository
# (If your main branch is called 'master', change 'main' to 'master' below)
git push origin main